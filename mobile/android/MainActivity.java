package com.floralnotepaper.mobile;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.view.View;
import android.content.res.Configuration;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.*;
import java.util.Collections;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private WebView web;
    private Notes notes;
    private MarkdownImages markdownImages;
    private Updates updates;
    private LanSync lanSync;
    private ValueCallback<Uri[]> fileChooser;
    private static final int CHOOSE_FILE = 32;
    private static final int SAVE_ATTACHMENT = 33;
    private static final int MAX_ATTACHMENT = 10 * 1024 * 1024;
    private final ExecutorService fileWorker = Executors.newSingleThreadExecutor();
    private String attachmentToSave;
    private boolean launchedWithPair;
    private boolean autoSyncTriggered;
    private static final String HOST = "appassets.androidplatform.net";
    private static final Pattern MARKDOWN_IMAGE_URL = Pattern.compile("/note-images/([a-f0-9]{32})/([a-f0-9]{64})");

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        notes = new Notes(this);
        markdownImages = new MarkdownImages(notes);
        updates = new Updates(this);
        lanSync = new LanSync(this, notes, markdownImages, () -> web.evaluateJavascript("window.floralRefreshLibrary?.()", null));
        web = new WebView(this);
        FrameLayout frame = new FrameLayout(this);
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        frame.setBackgroundColor(dark ? 0xff1c2420 : 0xfff6f3ec);
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0 :
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        frame.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        frame.addView(web);
        setContentView(frame);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileChooser != null) fileChooser.onReceiveValue(null);
                fileChooser = callback;
                try {
                    Intent picker = params.createIntent().setAction(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE);
                    startActivityForResult(picker, CHOOSE_FILE);
                } catch (ActivityNotFoundException e) {
                    fileChooser = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "找不到系统文件选择器。", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return true;
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!autoSyncTriggered && !launchedWithPair) {
                    autoSyncTriggered = true;
                    lanSync.autoSyncOnLaunch();
                }
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req) {
                Uri u = req.getUrl();
                String path = u.getPath();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getHost()) && path!=null && path.matches("/[a-zA-Z0-9._/-]+") && !path.contains("..")) {
                    Matcher image = MARKDOWN_IMAGE_URL.matcher(path);
                    if (image.matches() && "GET".equals(req.getMethod())) {
                        try {
                            WebResourceResponse response = markdownImages.serve(image.group(1), image.group(2));
                            if (response != null) return response;
                        } catch (RuntimeException ignored) { }
                    }
                    try {
                        String mime = path.endsWith(".html") ? "text/html"
                            : path.endsWith(".js") || path.endsWith(".mjs") ? "application/javascript"
                            : path.endsWith(".css") ? "text/css"
                            : path.endsWith(".woff2") ? "font/woff2"
                            : path.endsWith(".woff") ? "font/woff"
                            : path.endsWith(".ttf") ? "font/ttf" : "application/octet-stream";
                        return new WebResourceResponse(mime,"UTF-8",getAssets().open(path.substring(1)));
                    } catch(IOException ignored) { }
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(),"Floral");
        web.loadUrl("https://"+HOST+"/index.html");
        launchedWithPair = pair(getIntent());
        if (!launchedWithPair) updates.checkOnLaunch();
    }

    private final class Bridge {
        @JavascriptInterface public String list() {try{return notes.list();}catch(Exception e){return "null!";}}
        @JavascriptInterface public String search(String query) {try{return notes.search(query);}catch(Exception e){return "[]";}}
        @JavascriptInterface public String read(String id) {try{return notes.read(id);}catch(Exception e){return "";}}
        @JavascriptInterface public String imageReferences(String id) {try{return markdownImages.references(id);}catch(Exception e){return "{}";}}
        @JavascriptInterface public String save(String data) {try{notes.save(data);return "";}catch(Exception e){return "保存失败";}}
        @JavascriptInterface public String remove(String id) {try{notes.remove(id);return "";}catch(Exception e){return "删除失败";}}
        @JavascriptInterface public String version() {return updates.name();}
        @JavascriptInterface public void updates() {runOnUiThread(()->updates.settings());}
        @JavascriptInterface public void sync() {runOnUiThread(()->lanSync.settings());}
        @JavascriptInterface public void saveAttachment(String name, String data) {
            if (name == null || data == null || data.length() > ((MAX_ATTACHMENT + 2) / 3) * 4) return;
            String fileName = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
            runOnUiThread(() -> {
                if (attachmentToSave != null) return;
                Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, fileName.isEmpty() ? "附件" : fileName);
                try {
                    attachmentToSave = data;
                    startActivityForResult(picker, SAVE_ATTACHMENT);
                } catch (ActivityNotFoundException error) {
                    attachmentToSave = null;
                    Toast.makeText(MainActivity.this, "找不到系统文件保存窗口。", Toast.LENGTH_SHORT).show();
                }
            });
        }
        @JavascriptInterface public void openLink(String url) {
            Uri uri = Uri.parse(url);
            if (!("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) || uri.getHost() == null) return;
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "找不到可以打开链接的浏览器。", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }
    private boolean pair(Intent intent) {
        Uri u = intent.getData();
        if(u==null || !"floralnotes".equals(u.getScheme()) || !"pair".equals(u.getHost()) || !u.isHierarchical()) return false;
        updates.confirmSource(u.getQueryParameter("source"));return true;
    }
    @Override protected void onNewIntent(Intent intent) {super.onNewIntent(intent);setIntent(intent);pair(intent);}
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 31) updates.permissionResult();
        if (request == SAVE_ATTACHMENT) {
            String attachment = attachmentToSave;
            attachmentToSave = null;
            Uri target = result == RESULT_OK && data != null ? data.getData() : null;
            if (attachment != null && isPickerDocument(target)) saveAttachmentTo(target, attachment);
        }
        if (request == CHOOSE_FILE && fileChooser != null) {
            ValueCallback<Uri[]> callback = fileChooser;
            fileChooser = null;
            Uri[] files = WebChromeClient.FileChooserParams.parseResult(result, data);
            Uri file = files != null && files.length == 1 ? files[0] : null;
            // Only return a document chosen through Android's document picker.
            callback.onReceiveValue(isPickerDocument(file) ? files : null);
        }
    }
    private boolean isPickerDocument(Uri file) {
        return file != null && "content".equals(file.getScheme()) && file.getAuthority() != null
            && !file.getAuthority().startsWith(getPackageName() + ".");
    }

    private void saveAttachmentTo(Uri target, String attachment) {
        fileWorker.execute(() -> {
            String status;
            try {
                byte[] decoded = android.util.Base64.decode(attachment, android.util.Base64.DEFAULT);
                if (decoded.length > MAX_ATTACHMENT) throw new IOException("附件过大");
                try (OutputStream output = getContentResolver().openOutputStream(target, "w")) {
                    if (output == null) throw new IOException("无法打开文件");
                    output.write(decoded);
                }
                status = "附件已保存";
            } catch (IOException | RuntimeException error) {
                status = "保存附件失败";
            }
            final String message = status;
            runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); });
        });
    }
    @Override public void onBackPressed() {web.evaluateJavascript("typeof floralBack==='function' && floralBack()",r->{if(!"true".equals(r))super.onBackPressed();});}
    @Override protected void onDestroy() {
        if (fileChooser != null) fileChooser.onReceiveValue(null);
        updates.close();
        lanSync.close();
        fileWorker.shutdownNow();
        web.removeJavascriptInterface("Floral");
        web.destroy();
        notes.close();
        super.onDestroy();
    }
}

