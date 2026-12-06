package com.floralnotepaper.mobile;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteDoneException;
import android.database.sqlite.SQLiteStatement;
import android.os.ParcelFileDescriptor;
import android.webkit.WebResourceResponse;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.util.Base64;
import java.util.Collections;

final class MarkdownImages {
    private static final int MAX_IMAGE_BYTES = 8 * 1024 * 1024;
    private static final int MAX_TOTAL_BYTES = 16 * 1024 * 1024;

    private final Notes notes;

    MarkdownImages(Notes notes) {
        this.notes = notes;
    }

    static void createSchema(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE markdown_image_sets(note_id TEXT PRIMARY KEY, revision TEXT NOT NULL)");
        db.execSQL("CREATE TABLE markdown_images(note_id TEXT NOT NULL, source TEXT NOT NULL, digest TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(note_id,source))");
        db.execSQL("CREATE INDEX markdown_images_by_digest ON markdown_images(note_id,digest)");
    }

    String revision(String noteId) {
        try {
            return DatabaseUtils.stringForQuery(notes.getReadableDatabase(),
                "SELECT revision FROM markdown_image_sets WHERE note_id=?", new String[]{noteId});
        } catch (SQLiteDoneException missing) {
            return "";
        }
    }

    int replace(String noteId, JSONObject bundle) throws Exception {
        String revision = bundle.optString("revision", "");
        JSONArray items = bundle.getJSONArray("images");
        if ((items.length() > 0 && !revision.matches("[a-f0-9]{64}")) || items.length() > 200) {
            throw new IOException("Markdown 图片索引无效");
        }

        SQLiteDatabase db = notes.getWritableDatabase();
        db.beginTransaction();
        try {
            clear(db, noteId);
            int total = 0;
            for (int index = 0; index < items.length(); index++) {
                JSONObject item = items.getJSONObject(index);
                String source = item.getString("source");
                String digest = item.getString("digest");
                String mime = item.getString("mime");
                String encoded = item.getString("data");
                if (source.isEmpty() || source.length() > 2048 || !digest.matches("[a-f0-9]{64}")
                    || !mime.matches("image/(png|jpeg|gif|webp|bmp)") || encoded.length() > ((MAX_IMAGE_BYTES + 2) / 3) * 4) {
                    throw new IOException("Markdown 图片信息无效");
                }
                byte[] data = Base64.getDecoder().decode(encoded);
                total += data.length;
                if (data.length == 0 || data.length > MAX_IMAGE_BYTES || total > MAX_TOTAL_BYTES
                    || !digest.equals(LanProtocol.sha256(data))) throw new IOException("Markdown 图片数据校验失败");

                ContentValues image = new ContentValues();
                image.put("note_id", noteId);
                image.put("source", source);
                image.put("digest", digest);
                image.put("mime", mime);
                image.put("data", data);
                db.insertOrThrow("markdown_images", null, image);
            }
            if (items.length() > 0) {
                ContentValues set = new ContentValues();
                set.put("note_id", noteId);
                set.put("revision", revision);
                db.insertOrThrow("markdown_image_sets", null, set);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return items.length();
    }

    void clear(String noteId) {
        SQLiteDatabase db = notes.getWritableDatabase();
        db.beginTransaction();
        try {
            clear(db, noteId);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    static void clear(SQLiteDatabase db, String noteId) {
        String[] args = {noteId};
        db.delete("markdown_images", "note_id=?", args);
        db.delete("markdown_image_sets", "note_id=?", args);
    }

    String references(String noteId) throws Exception {
        JSONObject references = new JSONObject();
        try (Cursor row = notes.getReadableDatabase().rawQuery(
            "SELECT source,digest FROM markdown_images WHERE note_id=?", new String[]{noteId})) {
            while (row.moveToNext()) references.put(row.getString(0), row.getString(1));
        }
        return references.toString();
    }

    WebResourceResponse serve(String noteId, String digest) {
        String[] args = {noteId, digest};
        SQLiteDatabase db = notes.getReadableDatabase();
        try (SQLiteStatement image = db.compileStatement(
            "SELECT data FROM markdown_images WHERE note_id=? AND digest=? LIMIT 1")) {
            String mime = DatabaseUtils.stringForQuery(db,
                "SELECT mime FROM markdown_images WHERE note_id=? AND digest=? LIMIT 1", args);
            image.bindAllArgsAsStrings(args);
            ParcelFileDescriptor blob = image.simpleQueryForBlobFileDescriptor();
            if (blob == null) return null;
            return new WebResourceResponse(mime, null, 200, "OK",
                Collections.singletonMap("Cache-Control", "private, max-age=31536000, immutable"),
                new ParcelFileDescriptor.AutoCloseInputStream(blob));
        } catch (SQLiteDoneException missing) {
            return null;
        }
    }
}
