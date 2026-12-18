package io.github.avithegod2010.waarchiver;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import androidx.core.content.FileProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ExportSharingTest {
    private static void writeFixture(File file, byte[] fixture) throws Exception {
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(fixture);
        }
    }

    @Test
    public void onlyStagedExportsAreShareable() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String authority = context.getPackageName() + ".fileprovider";
        File exportRoot = new File(context.getCacheDir(), "shared-exports");
        assertTrue(exportRoot.isDirectory() || exportRoot.mkdirs());

        File export = File.createTempFile("sharing-test-", ".txt", exportRoot);
        File unrelated = File.createTempFile("unrelated-test-", ".txt", context.getCacheDir());
        try {
            byte[] fixture = "Synthetic export".getBytes(StandardCharsets.UTF_8);
            writeFixture(export, fixture);
            writeFixture(unrelated, fixture);
            assertEquals("content", FileProvider.getUriForFile(context, authority, export).getScheme());
            try {
                FileProvider.getUriForFile(context, authority, unrelated);
                fail("Unrelated app cache must not be shareable");
            } catch (IllegalArgumentException expected) {
                // The provider only resolves files explicitly staged for sharing.
            }
        } finally {
            export.delete();
            unrelated.delete();
        }
    }
}
