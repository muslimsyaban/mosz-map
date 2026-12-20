package id.mosz.map;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

// Draws map tiles from a PDF with Android's own PDF engine (native, much faster than pdf.js in the WebView).
// The page->tile maths stays in JavaScript (tested there); this only renders a block and writes its tiles.
@CapacitorPlugin(name = "PdfTiles")
public class PdfTilesPlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor(); // PdfRenderer is not thread-safe
    private String openPath = null;
    private ParcelFileDescriptor openFd = null;
    private PdfRenderer renderer = null;

    private File mapsDir() { File d = new File(getContext().getFilesDir(), "maps"); d.mkdirs(); return d; }
    private File tilesDir() { File d = new File(getContext().getFilesDir(), "tiles"); d.mkdirs(); return d; }
    private static String safe(String s) { return s == null ? "" : s.replaceAll("[^A-Za-z0-9_-]", ""); }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("application/pdf");
        startActivityForResult(call, i, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("Dibatalkan", "CANCEL");
            return;
        }
        Uri uri = result.getData().getData();
        String id = safe(call.getString("id"));
        worker.execute(() -> {
            File out = new File(mapsDir(), id + ".pdf");
            try {
                String name = "peta";
                try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                    if (c != null && c.moveToFirst()) name = c.getString(0);
                }
                try (InputStream in = getContext().getContentResolver().openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
                    byte[] buf = new byte[1 << 16];
                    int n;
                    while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                }
                call.resolve(describe(out, name));
            } catch (Exception e) {
                out.delete();
                call.reject("PDF tidak bisa dibuka: " + e.getMessage(), "OPEN");
            }
        });
    }

    // path, size and page size of a PDF in files/maps; opening it also proves Android can read it
    private JSObject describe(File out, String name) throws Exception {
        PdfRenderer r = open(out.getAbsolutePath());
        PdfRenderer.Page page = r.openPage(0);
        JSObject o = new JSObject();
        o.put("path", out.getAbsolutePath());
        o.put("name", name);
        o.put("size", out.length());
        o.put("pageW", page.getWidth());
        o.put("pageH", page.getHeight());
        page.close();
        return o;
    }

    // a PDF downloaded by the page (the admin's monthly map), written in base64 pieces to files/maps/<id>.pdf
    @PluginMethod
    public void write(PluginCall call) {
        String id = safe(call.getString("id"));
        String data = call.getString("data", "");
        boolean append = call.getBoolean("append", false);
        worker.execute(() -> {
            File out = new File(mapsDir(), id + ".pdf");
            try (OutputStream os = new FileOutputStream(out, append)) {
                os.write(android.util.Base64.decode(data, android.util.Base64.DEFAULT));
                call.resolve();
            } catch (Exception e) {
                call.reject("Gagal menyimpan peta: " + e.getMessage(), "WRITE");
            }
        });
    }

    @PluginMethod
    public void inspect(PluginCall call) {
        String id = safe(call.getString("id"));
        String name = call.getString("name", "peta");
        worker.execute(() -> {
            File out = new File(mapsDir(), id + ".pdf");
            try { call.resolve(describe(out, name)); }
            catch (Exception e) { out.delete(); call.reject("PDF tidak bisa dibuka: " + e.getMessage(), "OPEN"); }
        });
    }

    private PdfRenderer open(String path) throws Exception {
        if (path.equals(openPath) && renderer != null) return renderer;
        close();
        openFd = ParcelFileDescriptor.open(new File(path), ParcelFileDescriptor.MODE_READ_ONLY);
        renderer = new PdfRenderer(openFd);
        openPath = path;
        return renderer;
    }

    private void close() {
        try { if (renderer != null) renderer.close(); } catch (Exception ignored) { }
        try { if (openFd != null) openFd.close(); } catch (Exception ignored) { }
        renderer = null; openFd = null; openPath = null;
    }

    @PluginMethod
    public void render(PluginCall call) {
        worker.execute(() -> {
            Bitmap bmp = null;
            try {
                String path = call.getString("path");
                int w = call.getInt("w"), h = call.getInt("h");
                JSArray m = call.getArray("matrix"), clip = call.getArray("clip"), tiles = call.getArray("tiles");
                PdfRenderer r = open(path);
                PdfRenderer.Page page = r.openPage(0);
                bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                bmp.eraseColor(Color.WHITE);
                // canvas matrix [a b c d e f] (x' = a x + c y + e, y' = b x + d y + f) -> android.graphics.Matrix
                Matrix t = new Matrix();
                t.setValues(new float[] {
                    (float) m.getDouble(0), (float) m.getDouble(2), (float) m.getDouble(4),
                    (float) m.getDouble(1), (float) m.getDouble(3), (float) m.getDouble(5),
                    0f, 0f, 1f });
                page.render(bmp, null, t, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                page.close();
                // clear everything outside the map frame (legend, margins)
                Path frame = new Path();
                frame.moveTo((float) clip.getDouble(0), (float) clip.getDouble(1));
                for (int i = 2; i < clip.length(); i += 2) frame.lineTo((float) clip.getDouble(i), (float) clip.getDouble(i + 1));
                frame.close();
                frame.setFillType(Path.FillType.INVERSE_EVEN_ODD);
                Paint clear = new Paint();
                clear.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.CLEAR));
                new Canvas(bmp).drawPath(frame, clear);
                Bitmap.CompressFormat fmt = Build.VERSION.SDK_INT >= 30 ? Bitmap.CompressFormat.WEBP_LOSSY : Bitmap.CompressFormat.WEBP;
                for (int i = 0; i < tiles.length(); i++) {
                    JSONObject tile = tiles.getJSONObject(i);
                    File out = new File(tilesDir(), tile.getString("file").replace("..", ""));
                    out.getParentFile().mkdirs();
                    File tmp = new File(out.getPath() + ".tmp");
                    Bitmap part = Bitmap.createBitmap(bmp, tile.getInt("tx") * 256, tile.getInt("ty") * 256, 256, 256);
                    try (OutputStream os = new FileOutputStream(tmp)) { part.compress(fmt, 82, os); }
                    part.recycle();
                    tmp.renameTo(out); // never let the map read a half-written tile
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Gagal menggambar peta: " + e.getMessage(), "RENDER");
            } finally {
                if (bmp != null) bmp.recycle();
            }
        });
    }

    private static long sizeOf(File f) {
        if (!f.exists()) return 0;
        if (f.isFile()) return f.length();
        long s = 0;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) s += sizeOf(k);
        return s;
    }

    private static void deleteAll(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteAll(k);
        f.delete();
    }

    @PluginMethod
    public void usage(PluginCall call) {
        String id = safe(call.getString("id"));
        JSObject o = new JSObject();
        o.put("pdf", sizeOf(new File(mapsDir(), id + ".pdf")));
        o.put("tiles", sizeOf(new File(tilesDir(), id)));
        call.resolve(o);
    }

    // Delete a map's files; with fromZ, only the tiles at that zoom and closer (the "detail" drawn later)
    @PluginMethod
    public void remove(PluginCall call) {
        String id = safe(call.getString("id"));
        Integer fromZ = call.getInt("fromZ");
        worker.execute(() -> {
            File dir = new File(tilesDir(), id);
            if (fromZ == null) {
                File pdf = new File(mapsDir(), id + ".pdf");
                if (pdf.getAbsolutePath().equals(openPath)) close();
                pdf.delete();
                deleteAll(dir);
            } else {
                File[] zs = dir.listFiles();
                if (zs != null) for (File z : zs) {
                    try { if (Integer.parseInt(z.getName()) >= fromZ) deleteAll(z); } catch (NumberFormatException ignored) { }
                }
            }
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() { worker.execute(this::close); }
}
