package dk.uhre.shopping;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShoppingNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
