package id.mosz.map;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Downloads this app's own release APK and hands it to Android's installer. Android itself refuses an APK
// signed with another key, and always asks the user before installing.
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private static final String FROM = "https://github.com/muslimsyaban/mosz-map/releases/download/";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private File apk() { File d = new File(getContext().getCacheDir(), "update"); d.mkdirs(); return new File(d, "mosz-map.apk"); }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[65536]; int n;
        try (InputStream in = new FileInputStream(f)) { while ((n = in.read(buf)) > 0) md.update(buf, 0, n); }
        StringBuilder s = new StringBuilder();
        for (byte b : md.digest()) s.append(String.format("%02x", b));
        return s.toString();
    }

    // { url, sha256 } -> resolves when the whole, verified APK is on this phone; "progress" events carry done and total bytes
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", ""), want = call.getString("sha256", "");
        if (!url.startsWith(FROM) || !want.matches("[0-9a-f]{64}")) { call.reject("Alamat pembaruan tidak dikenal", "BAD_URL"); return; }
        worker.execute(() -> {
            File out = apk(), part = new File(out.getPath() + ".part");
            HttpURLConnection c = null;
            try {
                if (out.exists() && sha256(out).equals(want)) { call.resolve(); return; } // already here: Android asked for a permission first, or the install was put off
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(20000); c.setReadTimeout(30000);
                if (c.getResponseCode() != 200) { call.reject("Server menjawab " + c.getResponseCode(), "NET"); return; }
                long total = c.getContentLength(), done = 0, told = 0;
                byte[] buf = new byte[65536]; int n;
                try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(part)) {
                    while ((n = in.read(buf)) > 0) {
                        o.write(buf, 0, n); done += n;
                        if (done - told > 200000 || done == total) { told = done; notifyListeners("progress", new JSObject().put("done", done).put("total", total)); }
                    }
                }
                if (!sha256(part).equals(want)) { call.reject("File unduhan rusak", "BAD_FILE"); return; }
                out.delete();
                if (!part.renameTo(out)) { call.reject("Tidak bisa menyimpan unduhan", "DISK"); return; }
                call.resolve();
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), "NET");
            } finally {
                part.delete();
                if (c != null) c.disconnect();
            }
        });
    }

    // Opens Android's installer; the first time Android wants "install unknown apps" switched on for this app
    @PluginMethod
    public void install(PluginCall call) {
        if (!apk().exists()) { call.reject("Unduh dulu", "NO_FILE"); return; }
        if (allowed()) { open(call); return; }
        startActivityForResult(call, new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName())), "asked");
    }

    @ActivityCallback
    private void asked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (allowed()) open(call); else call.reject("Izin memasang belum diberikan", "NOT_ALLOWED");
    }

    private boolean allowed() { return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls(); }

    private void open(PluginCall call) {
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk());
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        } catch (Exception e) { call.reject(String.valueOf(e.getMessage()), "INSTALLER"); }
    }
}
