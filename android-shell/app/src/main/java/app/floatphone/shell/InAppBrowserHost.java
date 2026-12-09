package app.floatphone.shell;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 内置浏览器覆盖层（与主界面同屏）：角色通过插件控制它逛/发小红书等网页，
 * 用户能实时看到浏览器画面。不另开 Activity，保证聊天侧工具循环不中断。
 */
public class InAppBrowserHost {

    private static final Object LOCK = new Object();
    private static InAppBrowserHost instance = null;

    private WebView webView;
    private FrameLayout overlay;
    private FrameLayout chrome;
    private EditText addressBar;
    private View backBtn;
    private View forwardBtn;
    private View closeBtn;
    private ProgressBar progress;
    private TextView statusText;
    private boolean desktopMode = false;

    private Activity activity;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean fileChooserPending = false;
    private final List<String> pendingDialogs = new ArrayList<String>();
    private static final int REQ_FILE_CHOOSER = 60421;

    /** 创建单例（插件首次调用时用）。 */
    public static void create() {
        synchronized (LOCK) {
            if (instance == null) instance = new InAppBrowserHost();
        }
    }

    public static InAppBrowserHost getInstance() {
        synchronized (LOCK) {
            return instance;
        }
    }

    private InAppBrowserHost() {
    }

    /** 创建覆盖层并挂到 Activity 根布局（幂等）。 */
    @SuppressLint("SetJavaScriptEnabled")
    public synchronized boolean attach(ViewGroup root) {
        if (overlay != null && overlay.getParent() == root) {
            return true;
        }
        if (webView != null) {
            try { webView.destroy(); } catch (Exception ignored) { }
            webView = null;
        }
        Context ctx = root.getContext();
        if (ctx instanceof Activity) activity = (Activity) ctx;

        overlay = new FrameLayout(ctx);
        overlay.setBackgroundColor(Color.WHITE);

        chrome = new FrameLayout(ctx);
        chrome.setBackgroundColor(Color.rgb(240, 240, 244));
        FrameLayout.LayoutParams chromeLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(ctx, 48));
        chrome.setLayoutParams(chromeLp);

        LinearLayout bar = new LinearLayout(ctx);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(ctx, 6), 0, dp(ctx, 6), 0);
        FrameLayout.LayoutParams barLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT);
        bar.setLayoutParams(barLp);
        chrome.addView(bar);

        backBtn = iconButton(ctx, "‹", new View.OnClickListener() {
            @Override public void onClick(View v) { if (webView != null && webView.canGoBack()) webView.goBack(); }
        });
        backBtn.setEnabled(false);
        forwardBtn = iconButton(ctx, "›", new View.OnClickListener() {
            @Override public void onClick(View v) { if (webView != null && webView.canGoForward()) webView.goForward(); }
        });
        forwardBtn.setEnabled(false);
        View refreshBtn = iconButton(ctx, "↻", new View.OnClickListener() {
            @Override public void onClick(View v) { if (webView != null) webView.reload(); }
        });
        View desktopBtn = iconButton(ctx, "💻", new View.OnClickListener() {
            @Override public void onClick(View v) {
                desktopMode = !desktopMode;
                if (webView != null) {
                    String ua = desktopMode
                            ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
                            : null;
                    webView.getSettings().setUserAgentString(ua);
                    webView.reload();
                }
            }
        });

        addressBar = new EditText(ctx);
        addressBar.setSingleLine(true);
        addressBar.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        addressBar.setHint("输入网址，如 xiaohongshu.com");
        addressBar.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addressBar.setImeOptions(EditorInfo.IME_ACTION_GO);
        addressBar.setPadding(dp(ctx, 10), 0, dp(ctx, 10), 0);
        addressBar.setBackgroundColor(Color.WHITE);
        LinearLayout.LayoutParams addrLp = new LinearLayout.LayoutParams(0, dp(ctx, 36), 1f);
        addressBar.setLayoutParams(addrLp);
        addressBar.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO) {
                navigateTo(addressBar.getText().toString().trim());
                return true;
            }
            return false;
        });

        closeBtn = iconButton(ctx, "✕", new View.OnClickListener() {
            @Override public void onClick(View v) { detach(); }
        });

        bar.addView(backBtn);
        bar.addView(forwardBtn);
        bar.addView(refreshBtn);
        bar.addView(desktopBtn);
        bar.addView(addressBar);
        bar.addView(closeBtn);

        progress = new ProgressBar(ctx, null, android.R.attr.progressBarStyleHorizontal);
        FrameLayout.LayoutParams progLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(ctx, 3));
        progLp.topMargin = dp(ctx, 48);
        progress.setLayoutParams(progLp);
        progress.setMax(100);
        progress.setProgress(0);

        statusText = new TextView(ctx);
        statusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        statusText.setTextColor(Color.rgb(120, 120, 120));
        statusText.setPadding(dp(ctx, 8), 0, dp(ctx, 8), 0);
        FrameLayout.LayoutParams stLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stLp.topMargin = dp(ctx, 51);
        statusText.setLayoutParams(stLp);

        webView = new WebView(ctx);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(desktopMode ? null : s.getUserAgentString());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int newProgress) {
                progress.setProgress(newProgress);
                progress.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }
            @Override public void onReceivedTitle(WebView view, String title) {
                String url = view.getUrl();
                if (url != null && !url.isEmpty()) addressBar.setText(url);
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams fileChooserParams) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                fileChooserPending = true;
                if (activity == null) {
                    if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                    fileChooserPending = false;
                    return true;
                }
                Intent intent = fileChooserParams != null && fileChooserParams.createIntent() != null
                        ? fileChooserParams.createIntent()
                        : new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
                try {
                    activity.startActivityForResult(Intent.createChooser(intent, "选择文件/图片"), REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                    fileChooserPending = false;
                }
                return true;
            }
            @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                recordDialog("alert", message);
                result.confirm();
                return true;
            }
            @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                recordDialog("confirm", message);
                result.confirm();
                return true;
            }
            @Override public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                recordDialog("prompt", message);
                result.confirm(defaultValue == null ? "" : defaultValue);
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (url != null && !url.isEmpty()) addressBar.setText(url);
                backBtn.setEnabled(view.canGoBack());
                forwardBtn.setEnabled(view.canGoForward());
                statusText.setText("已加载：" + safeTitle(view.getTitle()) + "  " + url);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false;
            }
        });
        CookieManager.getInstance().setAcceptCookie(true);

        FrameLayout.LayoutParams webLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        webLp.topMargin = dp(ctx, 54);
        webView.setLayoutParams(webLp);

        overlay.addView(chrome);
        overlay.addView(progress);
        overlay.addView(statusText);
        overlay.addView(webView);

        root.addView(overlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlay.bringToFront();

        synchronized (LOCK) {
            instance = this;
        }
        return true;
    }

    public boolean isAttached() {
        return overlay != null && overlay.getParent() != null;
    }

    public void detach() {
        final InAppBrowserHost self = this;
        runOnUiThread(() -> {
            if (overlay != null && overlay.getParent() != null) {
                ((ViewGroup) overlay.getParent()).removeView(overlay);
            }
        });
        synchronized (LOCK) {
            if (instance == self) instance = null;
        }
    }

    public void open(String url) {
        runOnUiThread(() -> navigateTo(url));
    }

    private void navigateTo(String raw) {
        if (webView == null) return;
        String url = normalizeUrl(raw);
        if (url == null || url.isEmpty()) {
            statusText.setText("网址无效");
            return;
        }
        statusText.setText("正在打开 " + url + " …");
        webView.loadUrl(url);
    }

    private static String normalizeUrl(String raw) {
        if (raw == null) return null;
        String v = raw.trim();
        if (v.isEmpty()) return null;
        if (!v.contains("://")) v = "https://" + v;
        try {
            Uri u = Uri.parse(v);
            if (u.getHost() == null || u.getHost().isEmpty()) return null;
            return u.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private static String safeTitle(String t) {
        if (t == null || t.isEmpty()) return "";
        return t.length() > 30 ? t.substring(0, 30) : t;
    }

    // ── 命令执行（供插件调用，全部回主线程） ──

    public String snapshot() {
        return evalJsSync(SNAPSHOT_JS, 8000);
    }

    public String screenshot() {
        final AtomicReference<String> out = new AtomicReference<String>("{\"error\":\"browser_not_attached\"}");
        final CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(() -> {
            try {
                if (webView == null) {
                    out.set("{\"error\":\"browser_not_attached\"}");
                    latch.countDown();
                    return;
                }
                int w = webView.getWidth();
                int h = webView.getHeight();
                if (w <= 0 || h <= 0) {
                    out.set("{\"error\":\"empty_view\"}");
                    latch.countDown();
                    return;
                }
                Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bmp);
                webView.draw(canvas);
                ByteArrayOutputStream stream = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.JPEG, 70, stream);
                bmp.recycle();
                String b64 = Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP);
                out.set("{\"ok\":true,\"mime\":\"image/jpeg\",\"base64\":\"" + b64 + "\"}");
            } catch (Exception e) {
                out.set("{\"error\":\"screenshot_failed\",\"hint\":\"" + escapeJson(e.getMessage()) + "\"}");
            } finally {
                latch.countDown();
            }
        });
        await(latch, 8000);
        return out.get();
    }

    public String click(String ref) {
        return evalJsSync(CLICK_JS.replace("__REF__", escapeJson(ref)), 6000);
    }

    public String type(String ref, String text) {
        String js = TYPE_JS
                .replace("__REF__", escapeJson(ref))
                .replace("__TEXT__", escapeJson(text));
        return evalJsSync(js, 6000);
    }

    public String navigate(String url) {
        open(url);
        return "{\"ok\":true,\"url\":\"" + escapeJson(url) + "\"}";
    }

    public String back() {
        final AtomicReference<String> out = new AtomicReference<String>("{\"error\":\"browser_not_attached\"}");
        runOnUiThread(() -> {
            if (webView == null) { out.set("{\"error\":\"browser_not_attached\"}"); return; }
            boolean can = webView.canGoBack();
            if (can) webView.goBack();
            out.set(can ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"no_history\"}");
        });
        return out.get();
    }

    public String forward() {
        final AtomicReference<String> out = new AtomicReference<String>("{\"error\":\"browser_not_attached\"}");
        runOnUiThread(() -> {
            if (webView == null) { out.set("{\"error\":\"browser_not_attached\"}"); return; }
            boolean can = webView.canGoForward();
            if (can) webView.goForward();
            out.set(can ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"no_history\"}");
        });
        return out.get();
    }

    public String scroll(String direction) {
        String d = direction == null ? "down" : direction.toLowerCase();
        String js = SCROLL_JS.replace("__DIR__", "\"" + d + "\"");
        return evalJsSync(js, 6000);
    }

    public String evaluate(String js) {
        return evalJsSync(js, 6000);
    }

    public String uploadFile() {
        String js = "(function(){try{var els=document.querySelectorAll('input[type=file]');if(!els||els.length===0)return JSON.stringify({ok:false,error:'no_file_input'});var el=els[0];try{el.scrollIntoView({block:'center'});}catch(e){}el.click();return JSON.stringify({ok:true,count:els.length});}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}})();";
        return evalJsSync(js, 6000);
    }

    /** Activity 把 onActivityResult 转发到这里：处理系统文件选择器的结果。 */
    public static void handleActivityResult(int requestCode, int resultCode, Intent data) {
        InAppBrowserHost h;
        synchronized (LOCK) {
            h = instance;
        }
        if (h == null || requestCode != REQ_FILE_CHOOSER) return;
        ValueCallback<Uri[]> cb = h.filePathCallback;
        h.filePathCallback = null;
        h.fileChooserPending = false;
        if (cb == null) return;
        try {
            if (resultCode == Activity.RESULT_OK && data != null) {
                Uri[] uris = null;
                if (data.getData() != null) {
                    uris = new Uri[]{ data.getData() };
                } else if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    uris = new Uri[n];
                    for (int i = 0; i < n; i++) uris[i] = data.getClipData().getItemAt(i).getUri();
                }
                if (uris != null && uris.length > 0) {
                    cb.onReceiveValue(uris);
                    return;
                }
            }
        } catch (Exception ignored) { }
        cb.onReceiveValue(null);
    }

    private void recordDialog(String kind, String message) {
        synchronized (pendingDialogs) {
            pendingDialogs.add(kind + "：" + (message == null ? "" : message));
            if (pendingDialogs.size() > 5) pendingDialogs.remove(0);
        }
    }

    private String dialogsJson() {
        synchronized (pendingDialogs) {
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < pendingDialogs.size(); i++) {
                if (i > 0) sb.append(",");
                sb.append("\"").append(escapeJson(pendingDialogs.get(i))).append("\"");
            }
            sb.append("]");
            return sb.toString();
        }
    }

    public String getState() {
        final AtomicReference<String> out = new AtomicReference<String>("{\"error\":\"browser_not_attached\"}");
        runOnUiThread(() -> {
            if (webView == null) { out.set("{\"error\":\"browser_not_attached\"}"); return; }
            String url = webView.getUrl() != null ? webView.getUrl() : "";
            String title = webView.getTitle() != null ? webView.getTitle() : "";
            out.set("{\"ok\":true,\"url\":\"" + escapeJson(url) + "\",\"title\":\"" + escapeJson(title)
                    + "\",\"canGoBack\":" + webView.canGoBack()
                    + ",\"canGoForward\":" + webView.canGoForward()
                    + ",\"hasPendingFileChooser\":" + fileChooserPending
                    + ",\"dialogs\":" + dialogsJson() + "}");
        });
        return out.get();
    }

    private String evalJsSync(String js, long timeoutMs) {
        final AtomicReference<String> out = new AtomicReference<String>("{\"error\":\"browser_not_attached\"}");
        final CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(() -> {
            if (webView == null) {
                out.set("{\"error\":\"browser_not_attached\"}");
                latch.countDown();
                return;
            }
            try {
                webView.evaluateJavascript(js, value -> {
                    if (value == null) {
                        out.set("{\"error\":\"empty_js_result\"}");
                    } else {
                        // evaluateJavascript 返回带引号的 JSON 字符串
                        String v = value.trim();
                        if (v.startsWith("\"")) {
                            try {
                                out.set(new org.json.JSONTokener(v).nextValue().toString());
                            } catch (Exception e) {
                                out.set(v);
                            }
                        } else {
                            out.set(v);
                        }
                    }
                    latch.countDown();
                });
            } catch (Exception e) {
                out.set("{\"error\":\"js_failed\",\"hint\":\"" + escapeJson(e.getMessage()) + "\"}");
                latch.countDown();
            }
        });
        await(latch, timeoutMs);
        return out.get();
    }

    private static void await(CountDownLatch latch, long ms) {
        try {
            latch.await(ms, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
        }
    }

    private static void runOnUiThread(Runnable r) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            r.run();
        } else {
            new Handler(Looper.getMainLooper()).post(r);
        }
    }

    private static View iconButton(Context ctx, String label, View.OnClickListener listener) {
        FrameLayout btn = new FrameLayout(ctx);
        btn.setBackgroundColor(Color.TRANSPARENT);
        btn.setPadding(dp(ctx, 6), dp(ctx, 6), dp(ctx, 6), dp(ctx, 6));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(ctx, 40), dp(ctx, 40));
        btn.setLayoutParams(lp);
        btn.setClickable(true);
        btn.setFocusable(true);
        btn.setOnClickListener(listener);
        // 用 TextView 画符号更稳定（ImageButton 无内置图标）
        TextView tv = new TextView(ctx);
        tv.setText(label);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        tv.setTextColor(Color.rgb(50, 50, 50));
        tv.setGravity(Gravity.CENTER);
        btn.addView(tv, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return btn;
    }

    private static int dp(Context ctx, int value) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value,
                ctx.getResources().getDisplayMetrics());
    }

    private static String escapeJson(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        return sb.toString();
    }

    // ── 注入脚本 ──

    private static final String SNAPSHOT_JS =
        "(function(){" +
        "try{" +
        "var refs=window.__inappBrowserRefs=window.__inappBrowserRefs||{};" +
        "var next=1;var out=[];var max=200;" +
        "function norm(v){return String(v==null?'':v).replace(/\\s+/g,' ').trim();}" +
        "function visible(el){if(!el||el.nodeType!==1)return false;var tag=(el.tagName||'').toLowerCase();" +
        "if(tag==='body'||tag==='html')return true;var st=window.getComputedStyle(el);" +
        "if(!st||st.visibility==='hidden'||st.display==='none')return false;" +
        "var r=el.getBoundingClientRect();if(r.width<=2||r.height<=2)return false;return true;}" +
        "var els=document.querySelectorAll('*');" +
        "for(var i=0;i<els.length&&out.length<max;i++){" +
        "var el=els[i];if(!visible(el))continue;" +
        "var tag=(el.tagName||'').toLowerCase();" +
        "var text=norm(el.innerText||el.textContent||'');" +
        "var aria=norm(el.getAttribute('aria-label')||'');" +
        "var val=norm(el.value||'');" +
        "var ph=norm(el.getAttribute('placeholder')||'');" +
        "var role=norm(el.getAttribute('role')||'');" +
        "var isInput=tag==='input'||tag==='textarea'||tag==='select'||el.isContentEditable;" +
        "var isClick=tag==='a'||tag==='button'||role==='button'||role==='link'||el.onclick!=null||" +
        "(tag==='input'&&(el.type==='checkbox'||el.type==='radio'||el.type==='submit'||el.type==='button'||el.type==='search'||el.type==='file'));" +
        "var isImg=tag==='img';" +
        "var isTextBlock=tag==='h1'||tag==='h2'||tag==='h3'||tag==='h4'||tag==='p'||tag==='li';" +
        "if(!isInput&&!isClick&&!isImg&&!isTextBlock)continue;" +
        "if(!text&&!aria&&!val&&!ph&&!isImg)continue;" +
        "var ref='r'+(next++);refs[ref]=el;" +
        "var r=el.getBoundingClientRect();" +
        "out.push({ref:ref,tag:tag,text:text,aria:aria,role:role,type:isInput?norm(el.type||''):'',value:val,placeholder:ph,clickable:isClick,editable:isInput,img:isImg?norm(el.getAttribute('src')||''):'',x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)});" +
        "}" +
        "return JSON.stringify({ok:true,url:location.href,title:document.title,count:out.length,nodes:out});" +
        "}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}" +
        "})();";

    private static final String CLICK_JS =
        "(function(){" +
        "try{" +
        "var el=window.__inappBrowserRefs&&window.__inappBrowserRefs['__REF__'];" +
        "if(!el)return JSON.stringify({ok:false,error:'ref_not_found'});" +
        "try{el.scrollIntoView({block:'center'});}catch(e){}" +
        "if((el.tagName||'').toLowerCase()==='input'&&(el.getAttribute('type')||'').toLowerCase()==='file'){el.click();return JSON.stringify({ok:true,fileChooser:true});}" +
        "var r=el.getBoundingClientRect();" +
        "var x=r.left+r.width/2,y=r.top+r.height/2;" +
        "var ev=new MouseEvent('click',{bubbles:true,cancelable:true,view:window,clientX:x,clientY:y});" +
        "el.dispatchEvent(ev);" +
        "return JSON.stringify({ok:true,tag:(el.tagName||'').toLowerCase()});" +
        "}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}" +
        "})();";

    private static final String TYPE_JS =
        "(function(){" +
        "try{" +
        "var el=window.__inappBrowserRefs&&window.__inappBrowserRefs['__REF__'];" +
        "if(!el)return JSON.stringify({ok:false,error:'ref_not_found'});" +
        "el.focus();" +
        "if(el.isContentEditable){el.textContent='__TEXT__';}" +
        "else if(el.tagName==='TEXTAREA'||el.tagName==='INPUT'){el.value='__TEXT__';}" +
        "else{return JSON.stringify({ok:false,error:'not_editable'});}" +
        "el.dispatchEvent(new Event('input',{bubbles:true}));" +
        "el.dispatchEvent(new Event('change',{bubbles:true}));" +
        "return JSON.stringify({ok:true,length:'__TEXT__'.length});" +
        "}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}" +
        "})();";

    private static final String SCROLL_JS =
        "(function(){" +
        "try{" +
        "var d=document.documentElement||document.body;" +
        "var dir=__DIR__;" +
        "if(dir==='down')window.scrollBy(0,window.innerHeight*0.7);" +
        "else if(dir==='up')window.scrollBy(0,-window.innerHeight*0.7);" +
        "else if(dir==='left')window.scrollBy(-window.innerWidth*0.7,0);" +
        "else if(dir==='right')window.scrollBy(window.innerWidth*0.7,0);" +
        "return JSON.stringify({ok:true,x:Math.round(window.scrollX),y:Math.round(window.scrollY)});" +
        "}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}" +
        "})();";
}
