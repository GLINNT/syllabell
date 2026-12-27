package io.github.glinnt.syllabell;

import android.content.Context;
import com.google.mlkit.genai.common.FeatureStatus;
import com.google.mlkit.genai.summarization.Summarization;
import com.google.mlkit.genai.summarization.SummarizationRequest;
import com.google.mlkit.genai.summarization.Summarizer;
import com.google.mlkit.genai.summarization.SummarizerOptions;
import java.util.concurrent.TimeUnit;

/** For adults' test copies only: Google's terms don't allow this in apps that people under 18 are likely to use. */
final class Ai {
    /** null when this phone has no built-in model, or it's busy. */
    static String summary(Context c, String text) {
        Summarizer s = null;
        try {
            s = Summarization.getClient(SummarizerOptions.builder(c).setInputType(SummarizerOptions.InputType.ARTICLE)
                .setOutputType(SummarizerOptions.OutputType.THREE_BULLETS).setLanguage(SummarizerOptions.Language.ENGLISH)
                .setLongInputAutoTruncationEnabled(true).build());
            if (s.checkFeatureStatus().get(20, TimeUnit.SECONDS) == FeatureStatus.UNAVAILABLE) return null;
            // The first time, this also fetches the model, which can take a few minutes.
            String said = s.runInference(SummarizationRequest.builder(text).build()).get(5, TimeUnit.MINUTES).getSummary();
            return said == null || said.trim().isEmpty() ? null : said.trim();
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); return null; }
        catch (Exception e) { android.util.Log.w("Syllabell", "summary", e); return null; }
        finally { if (s != null) s.close(); }
    }
}
