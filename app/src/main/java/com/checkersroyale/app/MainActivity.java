package com.checkersroyale.app;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Checkers Royale 2.0:
 * Hosts the offline/online HTML5 app in a hardened WebView with:
 * - Android Keystore AES-GCM encrypted session storage (window.AndroidSecure)
 * - Exit bridge (window.Android.exit)
 * - Modern OnBackInvokedCallback (API 33+) + onBackPressed fallback (API 24-32)
 */
public class MainActivity extends Activity {
    private static final String KEY_ALIAS = "CheckersRoyaleSessionKey";
    private static final String PREFS_NAME = "cr_secure_prefs";
    private static final String PREF_TOKEN = "session_token_enc";
    private static final String PREF_IV = "session_token_iv";
    private static final int GCM_TAG_BITS = 128;

    private WebView web;
    private OnBackInvokedCallback backCallback;
    private final ExecutorService secureIo = Executors.newSingleThreadExecutor();
    private volatile String cachedToken = null;

    public class Bridge {
        @JavascriptInterface
        public void exit() {
            runOnUiThread(new Runnable() {
                public void run() { finish(); }
            });
        }
    }

    public class SecureStorageBridge {
        @JavascriptInterface
        public void saveToken(final String token) {
            if (token == null || token.isEmpty()) {
                clearToken();
                return;
            }
            cachedToken = token;
            secureIo.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        SecretKey key = getOrCreateSecretKey();
                        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                        cipher.init(Cipher.ENCRYPT_MODE, key);
                        byte[] iv = cipher.getIV();
                        byte[] enc = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
                        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                        prefs.edit()
                            .putString(PREF_TOKEN, Base64.encodeToString(enc, Base64.NO_WRAP))
                            .putString(PREF_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                            .apply();
                    } catch (Exception ignored) {
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().clear().apply();
                    }
                }
            });
        }

        @JavascriptInterface
        public String loadToken() {
            String cur = cachedToken;
            if (cur != null) return cur;
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                String encB64 = prefs.getString(PREF_TOKEN, null);
                String ivB64 = prefs.getString(PREF_IV, null);
                if (encB64 == null || ivB64 == null) {
                    cachedToken = "";
                    return "";
                }
                byte[] enc = Base64.decode(encB64, Base64.NO_WRAP);
                byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
                SecretKey key = getOrCreateSecretKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
                String dec = new String(cipher.doFinal(enc), StandardCharsets.UTF_8);
                cachedToken = dec;
                return dec;
            } catch (Exception ignored) {
                cachedToken = "";
                return "";
            }
        }

        @JavascriptInterface
        public void clearToken() {
            cachedToken = "";
            secureIo.execute(new Runnable() {
                @Override
                public void run() {
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().clear().apply();
                }
            });
        }
    }

    private SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private void handleBack() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("window.__crBack?window.__crBack():false", new ValueCallback<String>() {
            public void onReceiveValue(String v) {
                if (!"true".equals(v)) finish();
            }
        });
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        w.setStatusBarColor(Color.parseColor("#16191f"));
        w.setNavigationBarColor(Color.parseColor("#16191f"));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#302E2B"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        web.addJavascriptInterface(new Bridge(), "Android");
        web.addJavascriptInterface(new SecureStorageBridge(), "AndroidSecure");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !r.getUrl().toString().startsWith("file:///android_asset/");
            }
        });
        web.loadUrl("file:///android_asset/index.html");

        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = new OnBackInvokedCallback() {
                @Override
                public void onBackInvoked() { handleBack(); }
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback
            );
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    @Override protected void onPause() {
        super.onPause();
        try { CookieManager.getInstance().flush(); } catch (Exception ignored) {}
        if (web != null) web.onPause();
    }
    @Override protected void onStop() {
        try { CookieManager.getInstance().flush(); } catch (Exception ignored) {}
        super.onStop();
    }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= 33 && backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
        }
        if (web != null) web.destroy();
        secureIo.shutdown();
        super.onDestroy();
    }
}
