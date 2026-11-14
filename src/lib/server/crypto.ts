// AES-GCM encryption for Discogs tokens at rest. Payload is base64(iv || ciphertext+tag).
const IV_BYTES = 12;

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function toB64(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s);
}

async function importKey(keyB64: string): Promise<CryptoKey> {
	const raw = fromB64(keyB64);
	if (raw.length !== 32) throw new Error('TOKEN_ENC_KEY must be 32 bytes, base64-encoded');
	return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/**
 * `context` is bound into the ciphertext as AES-GCM additional data (domain separation): a payload
 * sealed for one purpose cannot be decrypted for another.
 */
export async function encrypt(plain: string, keyB64: string, context: string): Promise<string> {
	const key = await importKey(keyB64);
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const cipher = new Uint8Array(
		await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context) }, key, new TextEncoder().encode(plain))
	);
	const out = new Uint8Array(IV_BYTES + cipher.length);
	out.set(iv);
	out.set(cipher, IV_BYTES);
	return toB64(out);
}

export async function decrypt(payload: string, keyB64: string, context: string): Promise<string> {
	const key = await importKey(keyB64);
	const bytes = fromB64(payload);
	if (bytes.length <= IV_BYTES) throw new Error('invalid encrypted payload');
	const plain = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES), additionalData: new TextEncoder().encode(context) },
		key,
		bytes.slice(IV_BYTES)
	);
	return new TextDecoder().decode(plain);
}
