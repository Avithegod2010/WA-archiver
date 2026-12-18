// Usage: java scripts/VerifyAabSigner.java <bundle.aab> <expected SHA-256>
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Locale;
import java.util.jar.JarFile;

class VerifyAabSigner {
    public static void main(String[] args) throws Exception {
        if (args.length != 2 || !args[1].matches("(?i)[0-9a-f]{64}")) {
            throw new IllegalArgumentException("AAB verification requires one pinned SHA-256 signer fingerprint");
        }

        int verified = 0;
        try (var jar = new JarFile(args[0], true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                var name = entry.getName().toUpperCase(Locale.ROOT);
                // JAR signing bookkeeping is not a bundle payload. Do not
                // exempt arbitrary META-INF resources or nested files.
                if (entry.isDirectory() || name.equals("META-INF/MANIFEST.MF")
                    || name.matches("META-INF/[^/]+\\.(SF|RSA|DSA|EC)")) continue;

                // JarFile checks integrity during the read and populates
                // CodeSigners only once the full entry has been consumed.
                try (var input = jar.getInputStream(entry)) {
                    input.transferTo(OutputStream.nullOutputStream());
                }
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) {
                    throw new SecurityException("Bundle contains an unsigned or multiply signed payload entry");
                }
                var cert = signers[0].getSignerCertPath().getCertificates().get(0);
                var fingerprint = HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
                if (!fingerprint.equalsIgnoreCase(args[1])) {
                    throw new SecurityException("Bundle upload certificate does not match the configured pin");
                }
                verified++;
            }
        }
        if (verified == 0) throw new SecurityException("No signed bundle payload entries");
        System.out.printf("AAB verified: %,d payload entries; pinned upload signer %s%n", verified, args[1]);
    }
}
