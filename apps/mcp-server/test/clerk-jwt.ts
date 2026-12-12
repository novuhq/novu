/**
 * Signs JWTs the way a Clerk instance does, with a key this module makes and
 * serves as the instance's JWKS, so tests exercise Clerk's own signature,
 * expiry, type and audience checks on JWT-format tokens.
 */

/** Where Clerk's backend loads the instance's signing keys from, with the secret key. */
export const JWKS_URL = "https://api.clerk.com/v1/jwks";

const KID = "ins_test_key";

let keyPair: Promise<CryptoKeyPair> | undefined;

function signingKey(): Promise<CryptoKeyPair> {
	keyPair ??= crypto.subtle.generateKey(
		{
			hash: "SHA-256",
			modulusLength: 2048,
			name: "RSASSA-PKCS1-v1_5",
			publicExponent: new Uint8Array([1, 0, 1]),
		},
		true,
		["sign", "verify"],
	) as Promise<CryptoKeyPair>;

	return keyPair;
}

function base64url(data: ArrayBuffer | string): string {
	const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

/** The body Clerk's Backend API answers `GET /v1/jwks` with. */
export async function jwks(): Promise<{ keys: Record<string, unknown>[] }> {
	const { publicKey } = await signingKey();
	const jwk = await crypto.subtle.exportKey("jwk", publicKey);

	return { keys: [{ ...jwk, alg: "RS256", kid: KID, use: "sig" }] };
}

/**
 * A signed JWT. By default an OAuth access token (`typ: at+jwt`) for `user_1`,
 * valid for an hour; `claims` and `header` override any of it, so
 * `{ typ: "JWT" }` with a `sid` claim makes a session token.
 */
export async function clerkJwt(
	claims: Record<string, unknown>,
	header: Record<string, unknown> = {},
): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const encodedHeader = base64url(
		JSON.stringify({ alg: "RS256", kid: KID, typ: "at+jwt", ...header }),
	);
	const encodedPayload = base64url(
		JSON.stringify({
			client_id: "client_cursor",
			exp: now + 3600,
			iat: now - 5,
			iss: "https://clerk.mcp.example.test",
			jti: "oat_jwt_1",
			nbf: now - 5,
			scope: "user:org:read email profile offline_access",
			sub: "user_1",
			...claims,
		}),
	);

	const { privateKey } = await signingKey();
	const signature = await crypto.subtle.sign(
		"RSASSA-PKCS1-v1_5",
		privateKey,
		new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
	);

	return `${encodedHeader}.${encodedPayload}.${base64url(signature)}`;
}
