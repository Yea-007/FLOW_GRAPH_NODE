package com.floralnotepaper.mobile;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

public final class UpdateFile extends ContentProvider {
    static final Uri URI = Uri.parse("content://com.floralnotepaper.mobile.updates/release.apk");
    static File apk(Context ctx) {return new File(ctx.getCacheDir(),"release.apk");}
    private void check(Uri uri) {if(!URI.equals(uri)) throw new IllegalArgumentException("无效安装包");}
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri u){check(u);return "application/vnd.android.package-archive";}
    @Override public ParcelFileDescriptor openFile(Uri u,String mode) throws FileNotFoundException {
        check(u);if(!"r".equals(mode)) throw new FileNotFoundException("只读");
        return ParcelFileDescriptor.open(apk(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri u,String[] columns,String selection,String[] args,String sort){
        check(u); String[] names=columns!=null?columns:new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor c=new MatrixCursor(names);MatrixCursor.RowBuilder row=c.newRow();
        for (String name:names) row.add(OpenableColumns.DISPLAY_NAME.equals(name)?"floral.apk":OpenableColumns.SIZE.equals(name)?apk(getContext()).length():null);
        return c;
    }
    @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] args){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] args){throw new UnsupportedOperationException();}
}

