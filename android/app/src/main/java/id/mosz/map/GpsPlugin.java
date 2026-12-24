package id.mosz.map;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Looper;
import android.os.SystemClock;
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
    private LocationManager live;      // non-null while the map shows the live position
    private boolean liveWanted = false; // paused with the app, resumed after

    private final LocationListener liveListener = new LocationListener() {
        @Override public void onLocationChanged(Location l) { notifyListeners("fix", aged(l)); }
        @Override public void onStatusChanged(String p, int s, Bundle b) {}
        @Override public void onProviderEnabled(String p) {}
        @Override public void onProviderDisabled(String p) {}
    };

    static JSObject fix(Location l) {
        JSObject o = new JSObject();
        o.put("t", l.getTime());
        o.put("lat", l.getLatitude());
        o.put("lon", l.getLongitude());
        o.put("acc", l.hasAccuracy() ? l.getAccuracy() : 999);
        o.put("alt", l.hasAltitude() ? l.getAltitude() : JSONObject.NULL);
        return o;
    }

    // how old it is in ms, by the phone's own running time: its wall clock can be wrong
    static JSObject aged(Location l) {
        return fix(l).put("age", (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1000000L);
    }

    @PluginMethod
    public void watch(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "afterWatchPermission");
            return;
        }
        afterWatchPermission(call);
    }

    @PermissionCallback
    private void afterWatchPermission(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) { call.reject("Izin lokasi ditolak", "DENIED"); return; }
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null || !(lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER))) {
            call.reject("Lokasi HP mati. Nyalakan Lokasi di pengaturan HP.", "GPS_OFF");
            return;
        }
        liveWanted = true;
        startLive(lm);
        call.resolve();
    }

    private void startLive(LocationManager lm) {
        if (live != null) return;
        live = lm;
        try {
            Location best = null;
            for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
                if (!lm.isProviderEnabled(p)) continue;
                lm.requestLocationUpdates(p, 1000, 0, liveListener, Looper.getMainLooper());
                Location last = lm.getLastKnownLocation(p);
                if (last != null && (best == null || last.getTime() > best.getTime())) best = last;
            }
            if (best != null) notifyListeners("fix", aged(best)); // show something at once; fresh fixes follow
        } catch (SecurityException e) {
            live = null;
        }
    }

    private void stopLive() {
        if (live != null) live.removeUpdates(liveListener);
        live = null;
    }

    // Back on the map: leave like Android's own Back on a first screen (the app stays in memory)
    @PluginMethod
    public void leave(PluginCall call) {
        getActivity().moveTaskToBack(true);
        call.resolve();
    }

    @PluginMethod
    public void unwatch(PluginCall call) {
        liveWanted = false;
        stopLive();
        call.resolve();
    }

    @Override
    protected void handleOnPause() { stopLive(); } // the track service keeps recording; only the map dot pauses

    @Override
    protected void handleOnResume() {
        if (liveWanted && getPermissionState("location") == PermissionState.GRANTED) {
            startLive((LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE));
        }
    }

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
