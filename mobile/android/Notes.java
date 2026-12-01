package com.floralnotepaper.mobile;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.*;
import java.util.ArrayList;
import java.util.Collections;

final class Notes extends SQLiteOpenHelper {
    Notes(Context context) { super(context, "notes.db", null, 1); }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE notes(id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, preview TEXT NOT NULL, updated INTEGER NOT NULL, document TEXT NOT NULL)");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("未知的笔记库版本");
    }
    String list() throws JSONException {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,kind,title,preview,updated FROM notes ORDER BY updated DESC,id",null)) {
            while(c.moveToNext()) {
                JSONObject item = new JSONObject();
                for(int i=0;i<4;i++) item.put(c.getColumnName(i),c.getString(i));
                out.put(item.put("updated",c.getLong(4)));
            }
        }
        return out.toString();
    }
    String read(String id) { return DatabaseUtils.stringForQuery(getReadableDatabase(),"SELECT document FROM notes WHERE id=?",new String[]{id}); }
    void save(String raw) throws JSONException {
        JSONObject doc = new JSONObject(raw);
        String id = doc.getString("id"), kind = doc.getString("kind");
        if (!id.matches("[a-f0-9]{32}") || !(kind.equals("canvas") || kind.equals("markdown"))) throw new JSONException("无效笔记");
        String preview = doc.getString("content");
        if (kind.equals("canvas")) {
            JSONArray arr = doc.getJSONArray("boxes");
            ArrayList<JSONObject> boxes = new ArrayList<>();
            for(int i=0;i<arr.length();i++) boxes.add(arr.getJSONObject(i));
            Collections.sort(boxes,(a,b)->{int y=Integer.compare(a.optInt("y"),b.optInt("y"));return y!=0?y:Integer.compare(a.optInt("x"),b.optInt("x"));});
            StringBuilder s = new StringBuilder();
            for(JSONObject b : boxes) { s.append(b.getString("text")).append(' '); if(s.length()>150) break; }
            preview = s.toString();
        }
        preview = preview.replace('\n',' ').trim();
        ContentValues values = new ContentValues();
        values.put("id",id); values.put("kind",kind); values.put("title",doc.getString("title"));
        values.put("preview",preview.substring(0,Math.min(preview.length(),150))); values.put("updated",doc.getLong("updated")); values.put("document", raw);
        if(getWritableDatabase().replaceOrThrow("notes",null,values)<0) throw new IllegalStateException("保存失败");
    }
    void remove(String id) { getWritableDatabase().delete("notes","id=?",new String[]{id}); }
}

