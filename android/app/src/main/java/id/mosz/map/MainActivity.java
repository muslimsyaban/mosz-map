package id.mosz.map;

import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private long lastBack = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GpsPlugin.class);
        registerPlugin(PdfTilesPlugin.class);
        registerPlugin(UpdaterPlugin.class);
        super.onCreate(savedInstanceState);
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
