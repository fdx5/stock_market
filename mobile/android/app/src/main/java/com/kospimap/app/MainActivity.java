package com.kospimap.app;

import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.util.Collections;

public class MainActivity extends BridgeActivity {

    /*
     * AdSense for the web must not run inside an app's WebView unless the WebView is
     * registered with the Google Mobile Ads SDK. Until that is set up, the app refuses
     * ad requests; the site already hides its ad slots when the AdSense loader fails.
     */
    private static final String[] AD_HOSTS = {
        "googlesyndication.com",
        "doubleclick.net",
        "googleadservices.com",
        "adservice.google.com",
        "adtrafficquality.google",
    };

    private static boolean isAdHost(String host) {
        if (host == null) return false;
        for (String ad : AD_HOSTS) {
            if (host.equals(ad) || host.endsWith("." + ad)) return true;
        }
        return false;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (isAdHost(request.getUrl().getHost())) {
                    return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked in app",
                        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }
        });
    }
}
