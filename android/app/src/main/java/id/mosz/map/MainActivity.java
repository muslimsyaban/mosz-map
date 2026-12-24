package id.mosz.map;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private long lastBack = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GpsPlugin.class);
        registerPlugin(PdfTilesPlugin.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(FilesPlugin.class);
        super.onCreate(savedInstanceState);
        // white bars with dark icons, like the app's own header (from Android 15 on the root background below shows through instead)
        Window w = getWindow();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(w, w.getDecorView());
        w.setStatusBarColor(Color.WHITE);
        bars.setAppearanceLightStatusBars(true);
        if (Build.VERSION.SDK_INT >= 27) { w.setNavigationBarColor(Color.WHITE); bars.setAppearanceLightNavigationBars(true); }
        if (Build.VERSION.SDK_INT >= 35) { // Android 15 draws the app under the clock and the keyboard: keep clear of both
            View root = findViewById(android.R.id.content);
            root.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(root, (v, in) -> {
                Insets i = in.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }
        // Back gestures that arrive without a key event
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() { sendBack(); }
        });
    }

    // The Back key is caught before the WebView sees it (some WebViews act on it themselves)
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP) sendBack();
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    // Never wait for an answer from the page (WebViews differ in what evaluateJavascript returns):
    // the page decides and calls Gps.leave() when there is nothing left to go back to.
    private void sendBack() {
        long now = SystemClock.uptimeMillis();
        if (now - lastBack < 300) return; // one press can arrive both as a key and as a gesture
        lastBack = now;
        if (bridge != null) bridge.triggerJSEvent("backbutton", "document");
        else moveTaskToBack(true);
    }
}
