package com.qeixova.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public final class MainActivity extends Activity {
    private static final String HOME = "https://www.qeixova.com/app-start";
    private static final int PICK_PHOTO = 4201;
    private static final int TAKE_PHOTO = 4202;
    private static final int REQUEST_POST_NOTIFICATIONS = 4203;

    private WebView webView;
    private ProgressBar progress;
    private LinearLayout errorPanel;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraPhotoUri;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        configureWindow();
        buildScreen();
        configureWebView();
        if (state == null) {
            webView.loadUrl(HOME);
        } else {
            webView.restoreState(state);
        }
        requestNotificationPermission();
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                    new String[]{android.Manifest.permission.POST_NOTIFICATIONS},
                    REQUEST_POST_NOTIFICATIONS);
        }
    }

    private void configureWindow() {
        Window window = getWindow();
        window.setStatusBarColor(Color.rgb(26, 239, 34));
        window.setNavigationBarColor(Color.WHITE);
        window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
        }
    }

    private void buildScreen() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        } else {
            root.setFitsSystemWindows(true);
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.rgb(24, 151, 95)));
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP);
        root.addView(progress, progressParams);

        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setPadding(dp(28), dp(28), dp(28), dp(28));
        errorPanel.setBackgroundColor(Color.WHITE);
        errorPanel.setVisibility(View.GONE);
        TextView title = new TextView(this);
        title.setText("Can’t connect to Qeixova");
        title.setTextColor(Color.rgb(25, 36, 31));
        title.setTextSize(20);
        title.setGravity(Gravity.CENTER);
        errorPanel.addView(title);
        TextView detail = new TextView(this);
        detail.setText("Check your internet connection, then try again.");
        detail.setTextColor(Color.rgb(105, 115, 109));
        detail.setTextSize(15);
        detail.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams detailParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        detailParams.topMargin = dp(10);
        errorPanel.addView(detail, detailParams);
        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setOnClickListener(view -> {
            errorPanel.setVisibility(View.GONE);
            webView.reload();
        });
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        retryParams.topMargin = dp(12);
        errorPanel.addView(retry, retryParams);
        root.addView(errorPanel, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        root.requestApplyInsets();
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setMediaPlaybackRequiresUserGesture(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme();
                if ("https".equalsIgnoreCase(scheme) && isQeixovaHost(uri.getHost())) return false;
                if ("http".equalsIgnoreCase(scheme) && isQeixovaHost(uri.getHost())) {
                    view.loadUrl(uri.buildUpon().scheme("https").authority("www.qeixova.com").build().toString());
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    Toast.makeText(MainActivity.this, "No app can open this link.", Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                errorPanel.setVisibility(View.GONE);
                progress.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        android.webkit.WebResourceError error) {
                if (request.isForMainFrame()) {
                    progress.setVisibility(View.GONE);
                    errorPanel.setVisibility(View.VISIBLE);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progress.setProgress(newProgress);
                progress.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                showUploadOptions(params);
                return true;
            }
        });
    }

    private void showUploadOptions(WebChromeClient.FileChooserParams params) {
        boolean acceptsImages = false;
        String[] types = params.getAcceptTypes();
        if (types != null) {
            for (String type : types) {
                if (type == null || type.isEmpty() || type.startsWith("image/")) acceptsImages = true;
            }
        }
        if (!acceptsImages) {
            openPhotoPicker(params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Add task proof")
                .setItems(new String[]{"Take a photo", "Choose from photos"}, (dialog, which) -> {
                    if (which == 0) openCamera();
                    else openPhotoPicker(params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
                })
                .setOnCancelListener(dialog -> completeFileSelection(null))
                .show();
    }

    private void openCamera() {
        Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        if (camera.resolveActivity(getPackageManager()) == null) {
            Toast.makeText(this, "No camera app is available.", Toast.LENGTH_SHORT).show();
            completeFileSelection(null);
            return;
        }
        try {
            java.io.File pictures = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
            if (pictures == null) throw new IllegalStateException("Photo storage is unavailable");
            if (!pictures.exists() && !pictures.mkdirs()) throw new IllegalStateException("Could not create photo storage");
            String fileName = "qeixova-proof-" + System.currentTimeMillis() + ".jpg";
            java.io.File destination = new java.io.File(pictures, fileName);
            if (!destination.createNewFile()) throw new IllegalStateException("Could not create a photo destination");
            cameraPhotoUri = new Uri.Builder().scheme("content").authority("com.qeixova.app.camera").appendPath(fileName).build();
            camera.putExtra(android.provider.MediaStore.EXTRA_OUTPUT, cameraPhotoUri);
            camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(camera, TAKE_PHOTO);
        } catch (Exception error) {
            cameraPhotoUri = null;
            Toast.makeText(this, "Could not open the camera.", Toast.LENGTH_SHORT).show();
            completeFileSelection(null);
        }
    }

    private void openPhotoPicker(boolean multiple) {
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        picker.addCategory(Intent.CATEGORY_OPENABLE);
        picker.setType("image/*");
        picker.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        picker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(picker, PICK_PHOTO);
        } catch (Exception error) {
            Toast.makeText(this, "Could not open photos.", Toast.LENGTH_SHORT).show();
            completeFileSelection(null);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == TAKE_PHOTO) {
            if (resultCode == RESULT_OK && cameraPhotoUri != null) {
                completeFileSelection(new Uri[]{cameraPhotoUri});
            } else {
                if (cameraPhotoUri != null) {
                    java.io.File pictures = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
                    if (pictures != null) new java.io.File(pictures, cameraPhotoUri.getLastPathSegment()).delete();
                }
                completeFileSelection(null);
            }
            cameraPhotoUri = null;
        } else if (requestCode == PICK_PHOTO) {
            if (resultCode != RESULT_OK || data == null) {
                completeFileSelection(null);
                return;
            }
            if (data.getClipData() != null) {
                android.content.ClipData clips = data.getClipData();
                Uri[] results = new Uri[clips.getItemCount()];
                for (int i = 0; i < clips.getItemCount(); i++) results[i] = clips.getItemAt(i).getUri();
                completeFileSelection(results);
            } else if (data.getData() != null) {
                completeFileSelection(new Uri[]{data.getData()});
            } else {
                completeFileSelection(null);
            }
        }
    }

    private void completeFileSelection(Uri[] result) {
        if (fileCallback != null) {
            fileCallback.onReceiveValue(result);
            fileCallback = null;
        }
    }

    private static boolean isQeixovaHost(String host) {
        return host != null && (host.equalsIgnoreCase("qeixova.com")
                || host.equalsIgnoreCase("www.qeixova.com")
                || host.toLowerCase().endsWith(".qeixova.com"));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        completeFileSelection(null);
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
        }
        super.onDestroy();
    }
}
