package com.floralnotepaper.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.EditText;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;

final class Updates {
    private final Activity activity;
    private final SharedPreferences prefs;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final PackageInfo installed;
    private int generation;
    private boolean closed;
    private boolean downloading;
    private boolean pendingInstall;
    private static final int LIMIT = 128 * 1024 * 1024;
    Updates(Activity activity) {
        this.activity=activity;
        prefs=activity.getSharedPreferences("updates",Context.MODE_PRIVATE);
        try { installed=activity.getPackageManager().getPackageInfo(activity.getPackageName(),PackageManager.GET_SIGNATURES); }
        catch(PackageManager.NameNotFoundException e){throw new IllegalStateException(e);}
    }
    String name(){return installed.versionName;}
    private static long code(PackageInfo info){return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;}
    static String normalize(String value) throws Exception {
        URI u = new URI(value.trim());
        String host=u.getHost();
        if(!"http".equals(u.getScheme()) || host==null || !host.matches("[0-9]+(\\.[0-9]+){3}") ||
           u.getPort()<1 || u.getPort()>65535 || u.getUserInfo()!=null || u.getRawQuery()!=null || u.getFragment()!=null ||
           !(u.getRawPath().isEmpty()||"/".equals(u.getRawPath()))) throw new IOException("请输入电脑上显示的完整局域网地址和端口");
        String[] parts=host.split("\\.");
        int[] ip=new int[4];
        for(int i=0;i<4;i++){
            ip[i]=Integer.parseInt(parts[i]);if(ip[i]>255 || !Integer.toString(ip[i]).equals(parts[i]))throw new IOException("地址无效");
        }
        if(!(ip[0]==10 || ip[0]==172&&ip[1]>=16&&ip[1]<=31 || ip[0]==192&&ip[1]==168)) throw new IOException("请选择电脑的局域网地址");
        return "http://"+host+":"+u.getPort();
    }
    void confirmSource(String raw){
        final String url;
        try{url=normalize(raw==null?"":raw);}catch(Exception e){message("更新地址无效","请重新扫描电脑上的二维码，或在「版本与更新」中填写地址。");return;}
        new AlertDialog.Builder(activity).setTitle("连接这台电脑？").setMessage("从 "+url+" 检查花笺 Android 更新。笔记保存在手机上。")
          .setNegativeButton("取消",null).setPositiveButton("连接", (d,w)->{prefs.edit().putString("source",url).apply();check(true);}).show();
    }
    void settings(){
        String url=prefs.getString("source","");
        AlertDialog.Builder dialog=new AlertDialog.Builder(activity).setTitle("花笺 Android · "+name())
          .setMessage(url.isEmpty()?"扫描电脑分发工具的二维码，安装后在扫码页面点「连接到手机花笺」，也可手动填写地址。":"更新来源\n"+url)
          .setNegativeButton("关闭",null).setNeutralButton("填写地址",(d,w)->{
              EditText text=new EditText(activity);text.setSingleLine();text.setHint("http://192.168.1.2:47835");text.setText(url);
              new AlertDialog.Builder(activity).setTitle("电脑局域网地址").setView(text).setNegativeButton("取消",null)
                .setPositiveButton("连接",(dd,ww)->confirmSource(text.getText().toString())).show();
          });
        if(!url.isEmpty()) dialog.setPositiveButton("检查更新",(d,w)->check(true));
        dialog.show();
    }
    void checkOnLaunch(){if(!prefs.getString("source","").isEmpty())check(false);}
    void close(){closed=true;generation++;worker.shutdownNow();}
    void permissionResult(){
        if(!pendingInstall)return;
        pendingInstall=false;
        if(activity.getPackageManager().canRequestPackageInstalls() && UpdateFile.apk(activity).isFile()) install();
        else message("暂未安装","可随时回到「版本与更新」重新安装。");
    }
    private void message(String title,String text){if(!closed && !activity.isFinishing())new AlertDialog.Builder(activity).setTitle(title).setMessage(text).setPositiveButton("知道了",null).show();}
    private void done(int token,Runnable action){activity.runOnUiThread(()->{if(!closed && !activity.isFinishing() && token==generation)action.run();});}
    private static HttpURLConnection connection(String url) throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection(Proxy.NO_PROXY);
        c.setRequestProperty("Accept-Encoding","identity");c.setRequestProperty("Connection","close");
        c.setConnectTimeout(4500);c.setReadTimeout(12000);c.setUseCaches(false);c.setInstanceFollowRedirects(false);
        if(c.getResponseCode()!=200){c.disconnect();throw new IOException("电脑未提供对应的更新文件");}
        return c;
    }
    private static long copy(InputStream in,OutputStream out,long limit,MessageDigest hash) throws IOException{
        byte[] buf=new byte[16384];long total=0;int n;
        while((n=in.read(buf))!=-1){if(Thread.currentThread().isInterrupted())throw new InterruptedIOException();total+=n;if(total>limit)throw new IOException("更新文件大小异常");out.write(buf,0,n);if(hash!=null)hash.update(buf,0,n);}
        return total;
    }
    private static String hex(byte[] data){StringBuilder s=new StringBuilder();for(byte b:data)s.append(String.format(Locale.ROOT,"%02x",b&255));return s.toString();}
    private void check(boolean manual){
        if(downloading){if(manual)Toast.makeText(activity,"正在准备安装包",Toast.LENGTH_SHORT).show();return;}
        final int token=++generation;
        final String source=prefs.getString("source","");
        if(manual)Toast.makeText(activity,"正在连接电脑…",Toast.LENGTH_SHORT).show();
        worker.execute(()->{
            try{
                String base=normalize(source);
                HttpURLConnection c=connection(base+"/version.json");
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                try(InputStream in=c.getInputStream()){copy(in,bytes,32768,null);}finally{c.disconnect();}
                JSONObject m=new JSONObject(new String(bytes.toByteArray(),StandardCharsets.UTF_8));
                if(!activity.getPackageName().equals(m.getString("applicationId")))throw new IOException("更新包不属于花笺");
                long next=m.getLong("versionCode"), length=m.getLong("size");String nextName=m.getString("versionName"),sha=m.getString("sha256");
                if(next<1 || length<1 || length>LIMIT || !sha.matches("[a-f0-9]{64}"))throw new IOException("版本清单无效");
                done(token,()->{
                    if(next<=code(installed)){if(manual)message("已是最新版本","当前 "+name()+"，电脑提供 "+nextName+"。");return;}
                    if(m.optInt("minSdk",Integer.MAX_VALUE)>Build.VERSION.SDK_INT){message("系统版本过低","此更新暂不适用于本机。");return;}
                    new AlertDialog.Builder(activity).setTitle("发现新版 "+nextName)
                      .setMessage("当前版本 "+name()+"。更新将保留手机笔记。")
                      .setNegativeButton("稍后",null).setPositiveButton("下载安装",(d,w)->download(base,next,sha,length)).show();
                });
            } catch(Exception e){if(manual)done(token,()->message("无法检查更新","请让手机与电脑连接同一局域网，并打开电脑上的分发工具。\n"+e.getMessage()));}
        });
    }
    private void download(String base,long version,String expected,long size){
        if(downloading)return;
        downloading=true;final int token=++generation;
        Toast.makeText(activity,"正在下载并验证安装包…",Toast.LENGTH_LONG).show();
        worker.execute(()->{
            File temp=null;
            try{
                temp=File.createTempFile("floral-", ".apk",activity.getCacheDir());
                MessageDigest digest=MessageDigest.getInstance("SHA-256");
                long count;
                for(int attempt=0;;attempt++){
                    digest.reset();
                    HttpURLConnection c=null;
                    try{
                        c=connection(base+"/floral.apk");
                        try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(temp)){count=copy(in,out,size,digest);}
                        if(count<size)throw new EOFException("下载中断");
                        break;
                    }catch(IOException e){if(attempt>=1 || Thread.currentThread().isInterrupted())throw e;}
                    finally{if(c!=null)c.disconnect();}
                }
                if(count!=size || !hex(digest.digest()).equals(expected))throw new IOException("安装包下载不完整或摘要不符");
                PackageInfo pkg=activity.getPackageManager().getPackageArchiveInfo(temp.getAbsolutePath(),PackageManager.GET_SIGNATURES);
                if(pkg==null || !installed.packageName.equals(pkg.packageName) || code(pkg)!=version || version<=code(installed) ||
                   pkg.signatures==null || installed.signatures==null || installed.signatures.length==0 ||
                   !new HashSet<>(Arrays.asList(pkg.signatures)).equals(new HashSet<>(Arrays.asList(installed.signatures))))throw new IOException("安装包版本、包名或签名不符");
                if(!temp.renameTo(UpdateFile.apk(activity)))throw new IOException("无法保存安装包");
                done(token,()->{downloading=false;install();});
            }catch(Exception e){done(token,()->{downloading=false;message("更新未完成",e.getMessage()+"。原版本和笔记可继续使用。");});}
            finally{if(temp!=null)temp.delete();}
        });
    }
    private void install(){
        try{
            if(!activity.getPackageManager().canRequestPackageInstalls()){
                new AlertDialog.Builder(activity).setTitle("允许花笺发起安装").setMessage("请在系统页面允许此来源，返回后继续安装。")
                .setNegativeButton("取消",null).setPositiveButton("打开系统设置",(d,w)->{
                    pendingInstall=true;
                    activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+installed.packageName)),31);
                }).show();return;
            }
            Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(UpdateFile.URI,"application/vnd.android.package-archive")
              .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
        }catch(Exception e){message("无法打开安装器","可以从电脑二维码下载同一份 APK 后覆盖安装。");}
    }
}

