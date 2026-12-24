package id.mosz.map;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

// Exports (Excel, KML, section pictures): a WebView cannot save a file by itself.
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name"), type = call.getString("type", "application/octet-stream"), data = call.getString("data");
        if (name == null || data == null) { call.reject("File kosong"); return; }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            boolean downloads = Build.VERSION.SDK_INT >= 29; // older Androids need a storage permission for that folder: they get the share screen only
            Uri uri;
            if (downloads) {
                ContentResolver cr = getContext().getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, type);
                uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IOException("folder Download tidak bisa ditulisi");
                try (OutputStream o = cr.openOutputStream(uri)) { o.write(bytes); }
            } else {
                File f = new File(getContext().getCacheDir(), name.replaceAll("[/\\\\]", "_"));
                try (OutputStream o = new FileOutputStream(f)) { o.write(bytes); }
                uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            }
            JSObject r = new JSObject();
            r.put("uri", uri.toString());
            r.put("downloads", downloads);
            call.resolve(r);
        } catch (IOException | RuntimeException e) {
            call.reject("Gagal menyimpan file: " + e.getMessage());
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null) { call.reject("File kosong"); return; }
        Intent i = new Intent(Intent.ACTION_SEND).setType(call.getString("type", "*/*")).putExtra(Intent.EXTRA_STREAM, Uri.parse(uri)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(Intent.createChooser(i, null));
        call.resolve();
    }
}
