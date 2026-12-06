package com.floralnotepaper.mobile;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public final class LanProtocolTest {
    private static void check(boolean condition, String message) {
        if (!condition) {
            throw new AssertionError(message);
        }
    }

    private static void testFromCode() throws Exception {
        byte[] rawKey = new byte[32];
        for (int i = 0; i < rawKey.length; i++) rawKey[i] = (byte) (i + 1);
        String encodedKey = Base64.getUrlEncoder().withoutPadding().encodeToString(rawKey);
        LanProtocol parsed = LanProtocol.fromCode("FLORAL1:192.168.1.42:47836:" + encodedKey);
        check("192.168.1.42".equals(parsed.host), "host should match");
        check(parsed.port == 47836, "port should match");

        String[] invalid = {
            "",
            "BADPREFIX:192.168.1.42:47836:" + encodedKey,
            "FLORAL1:192.168.1.42:47836:short",
            "FLORAL1:192.168.1.42:99999:" + encodedKey,
            "FLORAL1:8.8.8.8:47836:" + encodedKey,
            "FLORAL1:192.168.1.42:0:" + encodedKey
        };
        for (String code : invalid) {
            boolean failed = false;
            try {
                LanProtocol.fromCode(code);
            } catch (Exception expected) {
                failed = true;
            }
            check(failed, "expected failure for invalid code: " + code);
        }
    }

    private static void testSha256() throws Exception {
        String actual = LanProtocol.sha256("abc".getBytes(StandardCharsets.UTF_8));
        check(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".equals(actual),
            "unexpected sha256: " + actual
        );
    }

    private static void testExchangeRoundTrip() throws Exception {
        byte[] keyBytes = new byte[32];
        for (int i = 0; i < keyBytes.length; i++) keyBytes[i] = (byte) (0x40 + i);
        SecretKeySpec secretKey = new SecretKeySpec(keyBytes, "AES");
        byte[] expectedRequest = "{\"op\":\"inventory\"}".getBytes(StandardCharsets.UTF_8);
        byte[] expectedResponse = "{\"value\":{\"ok\":true}}".getBytes(StandardCharsets.UTF_8);

        try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            int port = server.getLocalPort();
            Throwable[] serverError = new Throwable[1];
            Thread worker = new Thread(() -> {
                try (Socket client = server.accept()) {
                    DataInputStream in = new DataInputStream(client.getInputStream());
                    DataOutputStream out = new DataOutputStream(client.getOutputStream());
                    byte[] aad = new byte[25];
                    System.arraycopy("FLORALL1".getBytes(StandardCharsets.US_ASCII), 0, aad, 0, 8);
                    new SecureRandom().nextBytes(Arrays.copyOfRange(aad, 8, 24));
                    byte[] challenge = new byte[16];
                    new SecureRandom().nextBytes(challenge);
                    System.arraycopy(challenge, 0, aad, 8, 16);
                    out.write(aad, 0, 24);
                    out.flush();

                    aad[24] = 1;
                    int reqSize = in.readInt();
                    byte[] reqNonce = new byte[12];
                    in.readFully(reqNonce);
                    byte[] reqCipher = new byte[reqSize - 12];
                    in.readFully(reqCipher);
                    Cipher dec = Cipher.getInstance("AES/GCM/NoPadding");
                    dec.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(128, reqNonce));
                    dec.updateAAD(aad);
                    byte[] plain = dec.doFinal(reqCipher);
                    if (!Arrays.equals(expectedRequest, plain)) {
                        throw new IOException("request mismatch");
                    }

                    aad[24] = 2;
                    byte[] respNonce = new byte[12];
                    new SecureRandom().nextBytes(respNonce);
                    Cipher enc = Cipher.getInstance("AES/GCM/NoPadding");
                    enc.init(Cipher.ENCRYPT_MODE, secretKey, new GCMParameterSpec(128, respNonce));
                    enc.updateAAD(aad);
                    byte[] respCipher = enc.doFinal(expectedResponse);
                    out.writeInt(respNonce.length + respCipher.length);
                    out.write(respNonce);
                    out.write(respCipher);
                    out.flush();
                } catch (Throwable error) {
                    serverError[0] = error;
                }
            });
            worker.start();

            LanProtocol client = new LanProtocol("127.0.0.1", port, keyBytes);
            byte[] actualResponse = client.exchange(expectedRequest);
            worker.join(5000);
            if (serverError[0] != null) {
                throw new AssertionError("server error", serverError[0]);
            }
            check(Arrays.equals(expectedResponse, actualResponse), "response mismatch");
        }
    }

    public static void main(String[] args) throws Exception {
        testFromCode();
        testSha256();
        testExchangeRoundTrip();
        System.out.println("LanProtocolTest passed (3 checks)");
    }
}
