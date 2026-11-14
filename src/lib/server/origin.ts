/** True when the request's Origin header is present and equals the request URL's origin. */
export function isSameOrigin(request: Request, url: URL): boolean {
	const origin = request.headers.get('origin');
	return origin !== null && origin === url.origin;
}
