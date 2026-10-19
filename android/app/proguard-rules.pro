# The page calls the bridge's methods by name.
-keepclassmembers class tv.krida.app.Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
