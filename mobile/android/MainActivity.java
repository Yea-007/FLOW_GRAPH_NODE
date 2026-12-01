package com.floralnotepaper.mobile;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.view.View;
import android.content.res.Configuration;
import android.widget.FrameLayout;
import java.io.*;
import java.util.Collections;

public final class MainActivity extends Activity {
    private WebView web;
    private Notes notes;
    private Updates updates;
    private static final String HOST = "appassets.androidplatform.net";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        notes = new Notes(this);
        updates = new Updates(this);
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
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req) {
                Uri u = req.getUrl();
                String path = u.getPath();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getHost()) && path!=null && path.matches("/[a-zA-Z0-9._/-]+") && !path.contains("..")) {
                    try {
                        String mime = path.endsWith(".html")?"text/html":path.endsWith(".js")?"application/javascript":path.endsWith(".css")?"text/css":"application/octet-stream";
                        return new WebResourceResponse(mime,"UTF-8",getAssets().open(path.substring(1)));
                    } catch(IOException ignored) { }
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(),"Floral");
        web.loadUrl("https://"+HOST+"/index.html");
        if (!pair(getIntent())) updates.checkOnLaunch();
    }

    private final class Bridge {
        @JavascriptInterface public String list() {try{return notes.list();}catch(Exception e){return "null!";}}
        @JavascriptInterface public String read(String id) {try{return notes.read(id);}catch(Exception e){return "";}}
        @JavascriptInterface public String save(String data) {try{notes.save(data);return "";}catch(Exception e){return "保存失败";}}
        @JavascriptInterface public String remove(String id) {try{notes.remove(id);return "";}catch(Exception e){return "删除失败";}}
        @JavascriptInterface public String version() {return updates.name();}
        @JavascriptInterface public void updates() {runOnUiThread(()->updates.settings());}
    }
    private boolean pair(Intent intent) {
        Uri u = intent.getData();
        if(u==null || !"floralnotes".equals(u.getScheme()) || !"pair".equals(u.getHost()) || !u.isHierarchical()) return false;
        updates.confirmSource(u.getQueryParameter("source"));return true;
    }
    @Override protected void onNewIntent(Intent intent) {super.onNewIntent(intent);setIntent(intent);pair(intent);}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request==31)updates.permissionResult();}
    @Override public void onBackPressed() {web.evaluateJavascript("typeof floralBack==='function' && floralBack()",r->{if(!"true".equals(r))super.onBackPressed();});}
    @Override protected void onDestroy() {updates.close();web.removeJavascriptInterface("Floral");web.destroy();notes.close();super.onDestroy();}
}

