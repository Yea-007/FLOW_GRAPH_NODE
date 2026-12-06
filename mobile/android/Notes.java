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
    Notes(Context context) { super(context, "notes.db", null, 4); }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE notes(id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, preview TEXT NOT NULL, updated INTEGER NOT NULL, document TEXT NOT NULL, parent_id TEXT, sort_order INTEGER)");
        createSyncTable(db);
        MarkdownImages.createSchema(db);
    }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) createSyncTable(db);
        if (oldVersion < 3) {
            db.execSQL("ALTER TABLE notes ADD COLUMN parent_id TEXT");
            db.execSQL("ALTER TABLE notes ADD COLUMN sort_order INTEGER");
        }
        if (oldVersion < 4) MarkdownImages.createSchema(db);
    }
    private static void createSyncTable(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE sync_base(library TEXT NOT NULL, id TEXT NOT NULL, local_hash TEXT NOT NULL, remote_hash TEXT NOT NULL, PRIMARY KEY(library,id))");
    }

    static final class SyncBase {
        final String local;
        final String remote;
        SyncBase(String local, String remote) { this.local = local; this.remote = remote; }
    }

    SyncBase syncBase(String library, String id) {
        try (Cursor row = getReadableDatabase().rawQuery("SELECT local_hash,remote_hash FROM sync_base WHERE library=? AND id=?", new String[]{library, id})) {
            return row.moveToFirst() ? new SyncBase(row.getString(0), row.getString(1)) : null;
        }
    }

    void recordSync(String library, String id, String local, String remote) {
        ContentValues values = new ContentValues();
        values.put("library", library);
        values.put("id", id);
        values.put("local_hash", local);
        values.put("remote_hash", remote);
        getWritableDatabase().replaceOrThrow("sync_base", null, values);
    }
    String list() throws JSONException {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id,kind,title,preview,updated,parent_id,sort_order FROM notes ORDER BY sort_order IS NULL,sort_order,updated DESC,id",null)) {
            while(c.moveToNext()) {
                JSONObject item = new JSONObject();
                for(int i=0;i<4;i++) item.put(c.getColumnName(i),c.getString(i));
                item.put("updated", c.getLong(4));
                if (!c.isNull(5)) item.put("parentId", c.getString(5));
                out.put(item);
            }
        }
        return out.toString();
    }
    void applyHierarchy(JSONArray inventory) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (int index = 0; index < inventory.length(); index++) {
                JSONObject item = inventory.getJSONObject(index);
                String id = item.getString("id");
                String parent = item.optString("parentId", "");
                ContentValues layout = new ContentValues();
                if (parent.equals(id) || !parent.matches("[a-f0-9]{32}")) layout.putNull("parent_id");
                else layout.put("parent_id", parent);
                // The server already orders each group in desktop display order.
                layout.put("sort_order", index);
                db.update("notes", layout, "id=?", new String[]{id});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }
    String search(String query) {
        String trimmed = query == null ? "" : query.trim();
        if (trimmed.isEmpty()) return "[]";
        String escaped = trimmed
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_");
        String pattern = "%" + escaped + "%";
        JSONArray ids = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery(
                "SELECT id FROM notes WHERE title LIKE ? ESCAPE '\\' OR document LIKE ? ESCAPE '\\' LIMIT 200",
                new String[]{pattern, pattern})) {
            while (c.moveToNext()) ids.put(c.getString(0));
        }
        return ids.toString();
    }
    String read(String id) { return DatabaseUtils.stringForQuery(getReadableDatabase(),"SELECT document FROM notes WHERE id=?",new String[]{id}); }
    boolean hasNote(String id) {
        return DatabaseUtils.longForQuery(getReadableDatabase(), "SELECT EXISTS(SELECT 1 FROM notes WHERE id=?)", new String[]{id}) != 0;
    }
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
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (db.update("notes", values, "id=?", new String[]{id}) == 0) db.insertOrThrow("notes", null, values);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }
    void remove(String id) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("notes", "id=?", new String[]{id});
            MarkdownImages.clear(db, id);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }
}

