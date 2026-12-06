package com.floralnotepaper.mobile;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

final class LanProtocol {
    private static final byte[] MAGIC = "FLORALL1".getBytes(StandardCharsets.US_ASCII);
    private static final int MAX_FRAME = 32 * 1024 * 1024;
    private static final int NONCE = 12;
    private static final int TAG = 16;
    private static final SecureRandom RANDOM = new SecureRandom();

    final String host;
    final int port;
    private final SecretKeySpec key;

    LanProtocol(String host, int port, byte[] key) {
        this.host = host;
        this.port = port;
        this.key = new SecretKeySpec(key, "AES");
    }

    byte[] exchange(byte[] request) throws IOException, GeneralSecurityException {
        if (request.length > MAX_FRAME - NONCE - TAG) {
            throw new Failure("tooLarge", "单篇笔记太大，无法传输");
        }
        try (Socket socket = new Socket(Proxy.NO_PROXY)) {
            socket.connect(new InetSocketAddress(host, port), 4500);
            socket.setSoTimeout(30000);
            socket.setTcpNoDelay(true);
            DataInputStream input = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
            DataOutputStream output = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream()));
            byte[] aad = new byte[25];
            input.readFully(aad, 0, 24);
            if (!Arrays.equals(MAGIC, Arrays.copyOf(aad, 8))) throw new IOException("电脑上的花笺同步协议不匹配");
            aad[24] = 1;
            byte[] nonce = new byte[NONCE];
            RANDOM.nextBytes(nonce);
            byte[] sealed = cipher(Cipher.ENCRYPT_MODE, nonce, aad).doFinal(request);
            output.writeInt(nonce.length + sealed.length);
            output.write(nonce);
            output.write(sealed);
            output.flush();

            int size = input.readInt();
            if (size <= NONCE + TAG || size > MAX_FRAME) throw new IOException("电脑返回的同步数据大小异常");
            input.readFully(nonce);
            byte[] received = new byte[size - NONCE];
            input.readFully(received);
            aad[24] = 2;
            return cipher(Cipher.DECRYPT_MODE, nonce, aad).doFinal(received);
        }
    }

    private Cipher cipher(int mode, byte[] nonce, byte[] aad) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key, new GCMParameterSpec(TAG * 8, nonce));
        cipher.updateAAD(aad);
        return cipher;
    }

    static String normalizeLanUrl(String value) throws Exception {
        URI u = new URI(value.trim());
        String host = u.getHost();
        if (!"http".equals(u.getScheme()) || host == null || !host.matches("[0-9]+(\\.[0-9]+){3}")
            || u.getPort() < 1 || u.getPort() > 65535 || u.getUserInfo() != null
            || u.getRawQuery() != null || u.getFragment() != null
            || !(u.getRawPath().isEmpty() || "/".equals(u.getRawPath()))) {
            throw new IOException("请输入电脑上显示的完整局域网地址和端口");
        }
        String[] parts = host.split("\\.");
        int[] ip = new int[4];
        for (int i = 0; i < 4; i++) {
            ip[i] = Integer.parseInt(parts[i]);
            if (ip[i] > 255 || !Integer.toString(ip[i]).equals(parts[i])) {
                throw new IOException("地址无效");
            }
        }
        if (!(ip[0] == 10 || ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31 || ip[0] == 192 && ip[1] == 168)) {
            throw new IOException("请选择电脑的局域网地址");
        }
        return "http://" + host + ":" + u.getPort();
    }

    static LanProtocol fromCode(String raw) throws Exception {
        String[] parts = raw.trim().split(":", -1);
        if (parts.length != 4 || !"FLORAL1".equals(parts[0]) || !parts[3].matches("[A-Za-z0-9_-]{43}")) {
            throw new IOException("请粘贴电脑花笺显示的完整配对码");
        }
        URI address = URI.create(normalizeLanUrl("http://" + parts[1] + ":" + parts[2]));
        byte[] key = Base64.getUrlDecoder().decode(parts[3]);
        if (key.length != 32) throw new IOException("配对码长度不正确");
        return new LanProtocol(address.getHost(), address.getPort(), key);
    }

    static String sha256(byte[] value) throws GeneralSecurityException {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value);
        char[] out = new char[digest.length * 2];
        String hex = "0123456789abcdef";
        for (int i = 0; i < digest.length; i++) {
            out[i * 2] = hex.charAt((digest[i] & 255) >>> 4);
            out[i * 2 + 1] = hex.charAt(digest[i] & 15);
        }
        return new String(out);
    }

    static final class Failure extends IOException {
        final String code;
        Failure(String code, String message) { super(message); this.code = code; }
    }
}
