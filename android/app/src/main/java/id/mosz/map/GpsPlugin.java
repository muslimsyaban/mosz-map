package id.mosz.map;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import org.json.JSONObject;

// Track recording without Google services: plain LocationManager in a foreground service (works on Huawei).
@CapacitorPlugin(
    name = "Gps",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class GpsPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "afterLocation");
            return;
        }
        afterLocation(call);
    }

    @PermissionCallback
    private void afterLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Izin lokasi ditolak", "DENIED");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "begin"); // the result does not matter: recording works either way
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void begin(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("id kosong"); return; }
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null || !lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            call.reject("GPS HP mati. Nyalakan Lokasi di pengaturan HP.", "GPS_OFF");
            return;
        }
        Intent i = new Intent(getContext(), GpsService.class).putExtra("id", id);
        ContextCompat.startForegroundService(getContext(), i);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), GpsService.class));
        GpsService.setActive(getContext(), null);
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        String id = GpsService.active(getContext());
        JSObject r = new JSObject();
        r.put("running", id != null);
        r.put("id", id == null ? JSONObject.NULL : id);
        call.resolve(r);
    }

    @PluginMethod
    public void read(PluginCall call) {
        String id = call.getString("id");
        int from = call.getInt("from", 0);
        JSArray fixes = new JSArray();
        int total = 0;
        File f = GpsService.file(getContext(), id);
        if (id != null && f.exists()) {
            try (BufferedReader br = new BufferedReader(new FileReader(f))) {
                String line;
                while ((line = br.readLine()) != null) {
                    if (line.isEmpty()) continue;
                    if (total >= from) fixes.put(new JSONObject(line));
                    total++;
                }
            } catch (Exception e) {
                call.reject("Gagal membaca track: " + e.getMessage());
                return;
            }
        }
        JSObject r = new JSObject();
        r.put("fixes", fixes);
        r.put("total", total);
        call.resolve(r);
    }

    @PluginMethod
    public void batterySettings(PluginCall call) {
        Context c = getContext();
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        } catch (Exception e) {
            Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        }
        call.resolve();
    }
}
