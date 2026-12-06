package com.floralnotepaper.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.sqlite.SQLiteDatabase;
import android.text.InputType;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.EOFException;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class LanSync {
    private static final String PREF_AUTO_SYNC = "autoSync";
    private final Activity activity;
    private final Notes notes;
    private final MarkdownImages markdownImages;
    private final Runnable refresh;
    private final SharedPreferences prefs;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean running;
    private volatile boolean closed;

    LanSync(Activity activity, Notes notes, MarkdownImages markdownImages, Runnable refresh) {
        this.activity = activity;
        this.notes = notes;
        this.markdownImages = markdownImages;
        this.refresh = refresh;
        prefs = activity.getSharedPreferences("lan-sync", Context.MODE_PRIVATE);
    }

    void close() {
        closed = true;
        worker.shutdownNow();
    }

    void settings() {
        if (closed || running) return;
        String saved = prefs.getString("pairing", "");
        if (saved.isEmpty()) {
            pairingDialog();
            return;
        }
        String[] fields = saved.split(":", -1);
        String host = fields.length == 4 ? fields[1] : "已配对";
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(16 * activity.getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad / 2, pad, 0);
        CheckBox autoCheck = new CheckBox(activity);
        autoCheck.setText("启动时自动同步");
        autoCheck.setChecked(prefs.getBoolean(PREF_AUTO_SYNC, false));
        autoCheck.setOnCheckedChangeListener((button, checked) -> prefs.edit().putBoolean(PREF_AUTO_SYNC, checked).apply());
        box.addView(autoCheck);
        new AlertDialog.Builder(activity).setTitle("局域网同步")
            .setMessage("电脑 " + host + "\n\n双向同步 Markdown 和自由笔记。两端同时修改时保留冲突副本。")
            .setView(box)
            .setNegativeButton("关闭", null)
            .setNeutralButton("更换配对", (dialog, which) -> pairingDialog())
            .setPositiveButton("立即同步", (dialog, which) -> start(saved, false))
            .show();
    }

    void autoSyncOnLaunch() {
        if (closed || running || !prefs.getBoolean(PREF_AUTO_SYNC, false)) return;
        String saved = prefs.getString("pairing", "");
        if (!saved.isEmpty()) start(saved, true);
    }

    private void pairingDialog() {
        EditText code = new EditText(activity);
        code.setSingleLine(true);
        code.setHint("FLORAL1:…");
        code.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        new AlertDialog.Builder(activity).setTitle("配对电脑")
            .setMessage("在电脑花笺的「设置 → 局域网同步」开启服务，再粘贴配对码。首次同步会交换两端已有笔记。")
            .setView(code)
            .setNegativeButton("取消", null)
            .setPositiveButton("配对并同步", (dialog, which) -> start(code.getText().toString().trim(), false))
            .show();
    }

    private void start(String code, boolean autoMode) {
        final LanProtocol client;
        try {
            client = LanProtocol.fromCode(code);
        } catch (Exception error) {
            message("配对码无效", error.getMessage());
            return;
        }
        running = true;
        AlertDialog progress = new AlertDialog.Builder(activity).setTitle("正在同步笔记")
            .setMessage("请保持电脑花笺的同步服务开启。").setCancelable(false).show();
        worker.execute(() -> {
            Counts counts = new Counts();
            String problem = null;
            try {
                JSONObject inventory = (JSONObject) exchange(client, new JSONObject().put("op", "inventory").put("markdownImages", true));
                String library = inventory.getString("library");
                if (!library.matches("[a-f0-9]{32}")) throw new IOException("电脑笔记库标识无效");
                prefs.edit().putString("pairing", code).apply();
                JSONArray entries = inventory.getJSONArray("notes");
                sync(client, library, entries, inventory.optBoolean("hasMarkdownImages"), counts);
                checkRunning();
                if (inventory.optBoolean("hasHierarchy")) notes.applyHierarchy(entries);
            } catch (ConnectException | SocketTimeoutException error) {
                problem = "无法连接电脑。请确认两端在同一网络，电脑 IP 正确且同步服务已开启。";
            } catch (EOFException | GeneralSecurityException error) {
                problem = "同步连接已关闭。如果电脑已更换配对码，请重新配对后重试。";
            } catch (Exception error) {
                problem = error.getMessage() == null ? "同步连接失败，请重试。" : error.getMessage();
            }
            final String failure = problem;
            activity.runOnUiThread(() -> {
                if (closed || activity.isFinishing()) return;
                running = false;
                progress.dismiss();
                refresh.run();
                if (autoMode) {
                    if (failure != null) {
                        Toast.makeText(activity, "自动同步未完成，可稍后手动同步", Toast.LENGTH_SHORT).show();
                    } else if (counts.sent == 0 && counts.received == 0 && counts.conflicts == 0
                            && counts.images == 0 && counts.skipped == 0) {
                        Toast.makeText(activity, "已是最新", Toast.LENGTH_SHORT).show();
                    } else {
                        Toast.makeText(activity, counts.summary(), Toast.LENGTH_LONG).show();
                    }
                } else {
                    message(failure == null && counts.skipped == 0 ? "同步完成" : "同步未全部完成",
                        counts.summary() + (failure == null ? "" : "\n\n" + failure));
                }
            });
        });
    }

    private void message(String title, String text) {
        new AlertDialog.Builder(activity).setTitle(title).setMessage(text).setPositiveButton("知道了", null).show();
    }

    private void sync(LanProtocol client, String library, JSONArray inventory, boolean hasImages, Counts counts) throws Exception {
        Map<String, String> remote = new LinkedHashMap<>();
        Map<String, String> imageRevisions = new LinkedHashMap<>();
        for (int i = 0; i < inventory.length(); i++) {
            JSONObject item = inventory.getJSONObject(i);
            String id = item.getString("id"), revision = item.getString("revision");
            if (!id.matches("[a-f0-9]{32}") || !revision.matches("[a-f0-9]{64}") || remote.put(id, revision) != null) {
                throw new IOException("电脑笔记列表无效");
            }
            if (hasImages) imageRevisions.put(id, item.optString("imageRevision", ""));
        }
        Set<String> local = new LinkedHashSet<>();
        JSONArray entries = new JSONArray(notes.list());
        for (int i = 0; i < entries.length(); i++) local.add(entries.getJSONObject(i).getString("id"));
        Set<String> ids = new LinkedHashSet<>(remote.keySet());
        ids.addAll(local);
        for (String id : ids) {
            checkRunning();
            String raw = local.contains(id) ? notes.read(id) : null;
            try {
                syncNote(client, library, id, raw, remote.get(id), counts);
                String imageRevision = imageRevisions.get(id);
                if (imageRevision != null && notes.hasNote(id)) {
                    counts.images += syncImages(client, library, id, imageRevision);
                }
            } catch (LanProtocol.Failure error) {
                if (!"tooLarge".equals(error.code) && !"invalidCanvas".equals(error.code)) throw error;
                counts.skipped++;
            }
        }
    }

    private int syncImages(LanProtocol client, String library, String id, String expected) throws Exception {
        String previous = markdownImages.revision(id);
        if (expected.equals(previous)) return 0;
        if (expected.isEmpty()) {
            markdownImages.clear(id);
            return 0;
        }
        if (!expected.matches("[a-f0-9]{64}")) throw new IOException("电脑图片索引无效");
        Object response = exchange(client, new JSONObject().put("op", "images").put("library", library).put("id", id));
        checkRunning();
        return response == JSONObject.NULL ? 0 : markdownImages.replace(id, (JSONObject) response);
    }

    private void syncNote(LanProtocol client, String library, String id, String raw, String remote, Counts counts) throws Exception {
        Notes.SyncBase base = notes.syncBase(library, id);
        String localHash = raw == null ? null : hash(raw);
        boolean localChanged = raw != null && (base == null || !localHash.equals(base.local));
        boolean remoteChanged = remote != null && (base == null || !remote.equals(base.remote));

        if (localChanged) {
            JSONObject page = new JSONObject(raw);
            if ("canvas".equals(page.getString("kind")) && !page.has("background")) {
                page.put("background", new JSONObject().put("pattern", "dots").put("spacing", 20));
            }
            try {
                String saved = put(client, library, page, remote == null || base == null ? null : base.remote);
                checkRunning();
                notes.recordSync(library, id, localHash, saved);
                counts.sent++;
                return;
            } catch (LanProtocol.Failure error) {
                if (!"syncConflict".equals(error.code)) throw error;
            }
            JSONObject latest = get(client, library, id);
            if (latest == null) {
                String saved = put(client, library, page, null);
                checkRunning();
                notes.recordSync(library, id, localHash, saved);
                counts.sent++;
            } else {
                preserveConflict(client, library, id, page, localHash, latest);
                counts.conflicts++;
            }
        } else if (remoteChanged) {
            JSONObject latest = get(client, library, id);
            if (latest != null) {
                accept(library, id, latest, null, null);
                counts.received++;
            }
        }
    }

    private void preserveConflict(LanProtocol client, String library, String id, JSONObject local, String localHash, JSONObject remote) throws Exception {
        // The same conflict always reuses its copy ID after a partial transfer.
        String copyId = hash(library + ":" + id + ":" + localHash).substring(0, 32);
        String title = local.getString("title");
        local.put("id", copyId).put("title", (title.isEmpty() ? "无标题笔记" : title) + "（手机冲突副本）");
        String copyRevision = put(client, library, local, null);
        accept(library, id, remote, local, copyRevision);
    }

    private void accept(String library, String id, JSONObject response, JSONObject copy, String copyRevision) throws Exception {
        checkRunning();
        JSONObject page = response.getJSONObject("page");
        if (!id.equals(page.getString("id"))) throw new IOException("电脑返回了不同的笔记");
        if (!page.has("boxes")) page.put("boxes", new JSONArray());
        if (!page.has("content")) page.put("content", "");
        page.put("updated", System.currentTimeMillis());
        String document = page.toString();
        SQLiteDatabase database = notes.getWritableDatabase();
        database.beginTransaction();
        try {
            if (copy != null) {
                copy.put("updated", System.currentTimeMillis());
                String content = copy.toString();
                notes.save(content);
                notes.recordSync(library, copy.getString("id"), hash(content), copyRevision);
            }
            notes.save(document);
            notes.recordSync(library, id, hash(document), response.getString("revision"));
            database.setTransactionSuccessful();
        } finally {
            database.endTransaction();
        }
    }

    private static JSONObject get(LanProtocol client, String library, String id) throws Exception {
        Object value = exchange(client, new JSONObject().put("op", "get").put("library", library).put("id", id));
        return value == JSONObject.NULL ? null : (JSONObject) value;
    }

    private static String put(LanProtocol client, String library, JSONObject page, String revision) throws Exception {
        JSONObject request = new JSONObject().put("op", "put").put("library", library)
            .put("page", page).put("expected", revision == null ? JSONObject.NULL : revision);
        return ((JSONObject) exchange(client, request)).getString("revision");
    }

    private static Object exchange(LanProtocol client, JSONObject request) throws Exception {
        checkRunning();
        byte[] response = client.exchange(request.toString().getBytes(StandardCharsets.UTF_8));
        JSONObject result = new JSONObject(new String(response, StandardCharsets.UTF_8));
        if (result.has("error")) throw new LanProtocol.Failure(result.getString("error"), result.getString("message"));
        return result.get("value");
    }

    private static void checkRunning() throws InterruptedIOException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("同步已停止");
    }

    private static String hash(String value) throws GeneralSecurityException {
        return LanProtocol.sha256(value.getBytes(StandardCharsets.UTF_8));
    }

    private static final class Counts {
        int sent;
        int received;
        int conflicts;
        int images;
        int skipped;

        String summary() {
            String text = "上传 " + sent + " 篇，下载 " + received + " 篇，保留冲突副本 " + conflicts + " 篇。";
            if (images > 0) text += "\n同步图片 " + images + " 张。";
            return skipped == 0 ? text : text + "\n因容量或画布格式限制跳过 " + skipped + " 篇。";
        }
    }
}
