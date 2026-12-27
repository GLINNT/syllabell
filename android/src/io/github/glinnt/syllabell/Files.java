package io.github.glinnt.syllabell;

import android.content.Context;
import android.graphics.pdf.PdfRenderer;
import android.graphics.pdf.content.PdfPageTextContent;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads one file you asked about and says what's in it. All of it happens on this phone. Not for the main thread. */
final class Files {
    static final String PAGE = "\u0001"; // marks where a page or slide ends
    private static final int MOST_PAGES = 40, MOST_TEXT = 60_000, MOST_XML = 4_000_000;

    /** {about, how, pages, part} or {error}. how is "ai" for a real summary, "start" for the text itself. */
    static JSONObject about(Context c, JSONObject got) throws JSONException {
        String text; int pages = 0;
        if (got.has("text")) text = got.getString("text");
        else {
            byte[] file = android.util.Base64.decode(got.getString("data"), android.util.Base64.DEFAULT);
            try {
                if (starts(file, "%PDF")) {
                    if (Build.VERSION.SDK_INT < 35) return error("Reading PDFs needs Android 15 or newer.");
                    int[] count = new int[1]; text = pdf(c, file, count); pages = count[0];
                } else if (starts(file, "PK")) { int[] count = new int[1]; text = office(file, count); pages = count[0]; }
                else return error("I can't read this kind of file yet. PDF, Word and PowerPoint work.");
            } catch (IOException | RuntimeException e) { return error("I couldn't open this file. It may be locked or damaged."); }
        }
        text = text.replaceAll("[ \\t\\u00a0]+", " ").replaceAll("\\s*\\n\\s*", "\n").trim();
        if (text.length() < 30) return error("There's no text in this one. It may be a scan or just pictures.");
        JSONObject out = new JSONObject().put("pages", pages);
        if (text.length() > 400) {
            String summary = Ai.summary(c, text.replace(PAGE, "\n"));
            // The model reads about the first 3,000 words.
            if (summary != null) return out.put("how", "ai").put("about", summary).put("part", text.split("\\s+").length > 3000);
        }
        return out.put("how", "start").put("about", text); // home.js turns this into a short outline
    }

    private static JSONObject error(String why) throws JSONException { return new JSONObject().put("error", why); }

    private static boolean starts(byte[] file, String with) {
        if (file.length < with.length()) return false;
        for (int i = 0; i < with.length(); i++) if (file[i] != with.charAt(i)) return false;
        return true;
    }

    @android.annotation.TargetApi(35)
    private static String pdf(Context c, byte[] file, int[] count) throws IOException {
        File at = File.createTempFile("read", ".pdf", c.getCacheDir());
        try {
            try (FileOutputStream o = new FileOutputStream(at)) { o.write(file); }
            StringBuilder text = new StringBuilder();
            try (PdfRenderer all = new PdfRenderer(ParcelFileDescriptor.open(at, ParcelFileDescriptor.MODE_READ_ONLY))) {
                count[0] = all.getPageCount();
                for (int i = 0; i < Math.min(MOST_PAGES, count[0]) && text.length() < MOST_TEXT; i++)
                    try (PdfRenderer.Page page = all.openPage(i)) { for (PdfPageTextContent t : page.getTextContents()) text.append(t.getText()).append('\n'); text.append(PAGE); }
            }
            return text.toString();
        } finally { at.delete(); }
    }

    /** Word and PowerPoint files are zips of XML. */
    private static String office(byte[] file, int[] count) throws IOException {
        TreeMap<Integer, String> parts = new TreeMap<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(file))) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                String name = e.getName(); boolean slide = name.matches("ppt/slides/slide\\d{1,4}\\.xml");
                if (!slide && !name.equals("word/document.xml")) continue;
                ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] buf = new byte[8192];
                for (int n; (n = zip.read(buf)) > 0 && out.size() < MOST_XML; ) out.write(buf, 0, n);
                parts.put(slide ? Integer.parseInt(name.replaceAll("\\D", "")) : 0, out.toString("UTF-8").replaceAll("</[wa]:p>", "\n").replaceAll("<[^>]*>", "")
                    .replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&"));
                if (slide) count[0]++;
            }
        }
        String all = String.join("\n" + PAGE, parts.values());
        return all.length() > MOST_TEXT ? all.substring(0, MOST_TEXT) : all;
    }
}
