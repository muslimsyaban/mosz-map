package id.mosz.map;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GpsPlugin.class);
        registerPlugin(PdfTilesPlugin.class);
        super.onCreate(savedInstanceState);
        // Android Back asks the app (window.__onBack): close a sheet, go to the previous page, or leave from the map.
        // WebView history alone was unreliable after the app came back from the background.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null) { leave(); return; }
                bridge.getWebView().evaluateJavascript("window.__onBack ? window.__onBack() : false", (handled) -> {
                    if (!"true".equals(handled)) leave();
                });
            }

            private void leave() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
