/**
 * A fetch wrapper that sanitizes control characters in SSE response streams.
 *
 * Some LLM APIs (notably Anthropic) may send literal control characters
 * (tabs, etc.) in JSON SSE data lines when the model generates tool inputs
 * containing those characters. This violates the JSON spec and causes
 * `JSON.parse` to throw "Bad control character in string literal".
 *
 * This wrapper replaces problematic control characters with their JSON escape
 * sequences in the response body stream before the SDK parses them.
 */
export const sanitizeFetch: typeof globalThis.fetch = async (input, init) => {
	const response = await globalThis.fetch(input, init);

	const contentType = response.headers.get("content-type") || "";
	// Only transform SSE streams — leave other responses (e.g. JSON) untouched
	if (!contentType.includes("text/event-stream")) {
		return response;
	}

	if (!response.body) {
		return response;
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	const encoder = new TextEncoder();

	const transformed = new ReadableStream<Uint8Array>({
		async pull(controller) {
			const { done, value } = await reader.read();
			if (done) {
				controller.close();
				return;
			}
			// Decode, sanitize control chars (except \n and \r which are SSE delimiters)
			let text = decoder.decode(value, { stream: true });
			// Replace literal control characters that break JSON.parse:
			// \x09 = tab, \x08 = backspace, \x0c = form feed, \x00-\x07, \x0b, \x0e-\x1f
			// Preserve \x0a (LF) and \x0d (CR) as they are SSE line delimiters
			// eslint-disable-next-line no-control-regex
			text = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, (ch) => {
				const hex = ch.charCodeAt(0).toString(16).padStart(4, "0");
				return `\\u${hex}`;
			});
			controller.enqueue(encoder.encode(text));
		},
		cancel() {
			reader.cancel();
		},
	});

	return new Response(transformed, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers,
	});
};
