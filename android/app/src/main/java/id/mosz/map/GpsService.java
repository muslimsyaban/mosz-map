package id.mosz.map;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import java.io.File;
import java.io.FileWriter;
import org.json.JSONObject;

// Foreground service: appends one JSON line per GPS fix to files/tracks/<id>.jsonl, so nothing is lost if the WebView dies.
public class GpsService extends Service implements LocationListener {
    private static final String CHANNEL = "track";
    private static final String PREFS = "gps";
    private String id;
    private LocationManager lm;
    private PowerManager.WakeLock wake;

    static File file(Context c, String id) {
        File dir = new File(c.getFilesDir(), "tracks");
        dir.mkdirs();
        return new File(dir, (id == null ? "none" : id.replaceAll("[^A-Za-z0-9_-]", "")) + ".jsonl");
    }

    static String active(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE).getString("active", null); }

    static void setActive(Context c, String id) {
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("active", id).apply();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String fromIntent = intent == null ? null : intent.getStringExtra("id");
        id = fromIntent != null ? fromIntent : active(this); // restarted by the system after being killed
        if (id == null) { stopSelf(); return START_NOT_STICKY; }
        setActive(this, id);
        Notification n = notification();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(1, n);
        } catch (Exception e) {
            // Android 12+ may refuse a restart from the background; the app restarts it when the track screen opens
            stopSelf();
            return START_NOT_STICKY;
        }
        if (lm == null) {
            lm = (LocationManager) getSystemService(LOCATION_SERVICE);
            try {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, Looper.getMainLooper());
            } catch (SecurityException e) {
                stopSelf();
                return START_NOT_STICKY;
            }
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mosz:track");
            wake.acquire();
        }
        return START_STICKY;
    }

    private Notification notification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Rekam track", NotificationManager.IMPORTANCE_LOW));
        }
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("mosz map merekam track")
            .setContentText("Ketuk untuk membuka")
            .setSmallIcon(getApplicationInfo().icon)
            .setOngoing(true)
            .setContentIntent(pi)
            .build();
    }

    @Override
    public void onLocationChanged(Location l) {
        try (FileWriter w = new FileWriter(file(this, id), true)) {
            JSONObject o = new JSONObject();
            o.put("t", l.getTime());
            o.put("lat", l.getLatitude());
            o.put("lon", l.getLongitude());
            o.put("acc", l.hasAccuracy() ? l.getAccuracy() : 999);
            o.put("alt", l.hasAltitude() ? l.getAltitude() : JSONObject.NULL);
            w.write(o.toString());
            w.write("\n");
        } catch (Exception ignored) {
            // a lost fix is acceptable; the next one comes a second later
        }
    }

    @Override public void onStatusChanged(String p, int s, Bundle b) {}
    @Override public void onProviderEnabled(String p) {}
    @Override public void onProviderDisabled(String p) {}

    @Override
    public void onDestroy() {
        if (lm != null) lm.removeUpdates(this);
        if (wake != null && wake.isHeld()) wake.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
