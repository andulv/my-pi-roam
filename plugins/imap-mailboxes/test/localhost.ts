import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Per-fixture IMAPS server identity. mbsync also needs the certificate on disk.
export async function localhost(root: string) {
	const keyFile = join(root, "key.pem"),
		certFile = join(root, "cert.pem");
	execFileSync(
		"openssl",
		[
			..."req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1".split(" "),
			"-keyout",
			keyFile,
			"-out",
			certFile,
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=DNS:localhost",
		],
		{ stdio: "ignore" },
	);
	return { certFile, tls: { key: await readFile(keyFile), cert: await readFile(certFile) } };
}
