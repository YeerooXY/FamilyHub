using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi : IDisposable
{
    private readonly HttpClient http;
    private CookieContainer cookies = new();
    private string? csrf;
    private readonly Queue<(string Profile, long At, string Id)> feedbackRequests = new();
    public const string ActivityHeader = "X-FamilyHub-Activity";
    public const string BackgroundActivity = "background";

    public Uri ServerOrigin { get; }
    public string? UserName { get; private set; }
    public IScreenDataCache? ScreenCache { get; set; }
    public event Action<FamilyHubApi, Exception>? ServerRequestFailed;
    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public string[] RecentFeedbackRequests(string profile)
    {
        lock (feedbackRequests)
            return feedbackRequests.Where(entry => entry.Profile == profile && entry.At >= DateTimeOffset.UtcNow.ToUnixTimeSeconds() - 900)
                .Select(entry => entry.Id).ToArray();
    }

    public FamilyHubApi(Uri server) : this(server, DefaultHandler()) { }

    // Cookies are kept here, from Set-Cookie headers. On iOS HttpClientHandler wraps NSURLSession, which handles
    // Set-Cookie itself and leaves the session cookie out of the response, so the server never sees its CSRF
    // session again. The managed handler (as on Windows) passes every header through.
    private static HttpMessageHandler DefaultHandler()
    {
        const System.Net.DecompressionMethods compression = System.Net.DecompressionMethods.GZip | System.Net.DecompressionMethods.Brotli;
        if (OperatingSystem.IsIOS() || OperatingSystem.IsMacCatalyst())
            return new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false, AutomaticDecompression = compression };
        var handler = new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, AutomaticDecompression = compression };
        return OperatingSystem.IsAndroid() ? new QuietCloseHandler(handler) : handler;
    }

    // Supplied handlers must not follow redirects: each destination is checked before sending credentials.
    public FamilyHubApi(Uri server, HttpMessageHandler handler)
    {
        ServerOrigin = NormalizeOrigin(server);
        http = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(10) };
    }

    public static Uri NormalizeOrigin(Uri server)
    {
        if (!server.IsAbsoluteUri || server.Scheme != Uri.UriSchemeHttps || server.UserInfo.Length != 0
            || server.AbsolutePath != "/" || server.Query.Length != 0 || server.Fragment.Length != 0)
            throw new ArgumentException("Enter an HTTPS server address without a path, credentials, query or fragment.");
        return new Uri(server.GetLeftPart(UriPartial.Authority) + "/");
    }

    public Uri ResolveUri(string path)
    {
        if (!Uri.TryCreate(ServerOrigin, path, out var uri) || uri.Scheme != ServerOrigin.Scheme
            || uri.Host != ServerOrigin.Host || uri.Port != ServerOrigin.Port || uri.UserInfo.Length != 0)
            throw new ArgumentException("The request must stay on the configured FamilyHub server.");
        return uri;
    }

    public async Task LoginAsync(string user, string password, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(user) || user.Length > 64 || string.IsNullOrEmpty(password) || password.Length > 256)
            throw new ArgumentException("Enter a username and password.");
        cookies = new CookieContainer(); csrf = null; UserName = null; ScreenCache = null;
        string loginToken;
        using (var measurement = MeasureRequest())
        using (var loginPage = await SendAsync(HttpMethod.Get, "/login", null, cancellationToken, measurement: measurement))
        {
            await EnsureSuccessAsync(loginPage, cancellationToken, measurement);
            loginToken = FindHtmlAttribute(await ReadMeasuredStringAsync(loginPage.Content, cancellationToken, measurement), "input", "name", "csrf_token", "value");
        }
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["username"] = user, ["password"] = password, ["remember"] = "1", ["csrf_token"] = loginToken
        });
        using var login = await SendAsync(HttpMethod.Post, "/login", form, cancellationToken);
        await EnsureSuccessAsync(login, cancellationToken);
        using var homeMeasurement = MeasureRequest();
        using var home = await SendAsync(HttpMethod.Get, "/", null, cancellationToken, measurement: homeMeasurement);
        await EnsureSuccessAsync(home, cancellationToken, homeMeasurement);
        csrf = FindHtmlAttribute(await ReadMeasuredStringAsync(home.Content, cancellationToken, homeMeasurement), "meta", "name", "csrf-token", "content");
        UserName = user.Trim();
    }

    private sealed record HandoffStatus(string State, string Target);

    internal static bool IsLibraryRecordingId(string id) =>
        Regex.IsMatch(id, @"\A(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})\z");

    public async Task<MusicTrack?> GetLibraryRecordingAsync(string id, CancellationToken cancellationToken = default)
    {
        if (!IsLibraryRecordingId(id))
            throw new ArgumentException("Invalid recording identifier.", nameof(id));
        var response = await RequestJsonAsync<LibraryResponse>(HttpMethod.Get, "/api/library?id=" + id,
            cancellationToken: cancellationToken, background: true);
        if (response.Results.Count == 0) return null;
        if (response.Results.Count != 1 || response.Results[0].Id != id)
            throw new InvalidDataException("The library record does not match this recording.");
        return response.Results[0];
    }

    private readonly Dictionary<(string? Profile, string Video), (DateTimeOffset Started, Task<RecordingJob> Request)> recordingRequests = [];

    private readonly Dictionary<string, (bool Lite, string Tag)> listTags = [];

    public Task LegacyLoginAsync(string user, string password, CancellationToken cancellationToken = default) => LoginAsync(user, password, cancellationToken);

    public async Task<ProfileConnection> ConnectAsync(CancellationToken cancellationToken = default, bool background = false)
    {
        ProfileConnection result;
        try { result = await RequestJsonAsync<ProfileConnection>(HttpMethod.Get, "/api/connect", cancellationToken: cancellationToken, background: background); }
        catch (FamilyHubApiException error) when (error.StatusCode is 404 or 409)
        { throw new InvalidOperationException("Family profiles are unavailable on this server. Check the server address and enable family profile mode on the server.", error); }
        catch (JsonException error)
        { throw new InvalidDataException("Could not read the server response. Check that the address points to FamilyHub.", error); }
        if (!result.FamilyProfiles || string.IsNullOrWhiteSpace(result.CsrfToken))
            throw new InvalidDataException("This server does not support family profiles.");
        csrf = result.CsrfToken;
        return result;
    }

    public async Task<ProfileSelection> SelectProfileAsync(string id, CancellationToken cancellationToken = default, bool background = false, string? password = null, bool createPassword = false)
    {
        if (string.IsNullOrWhiteSpace(id) || id.Length > 64) throw new ArgumentException("Choose a profile.");
        var result = await RequestJsonAsync<ProfileSelection>(HttpMethod.Post, createPassword ? "/api/profile/password-setup" : "/api/profile/select", new { profile_id = id, password }, cancellationToken, background);
        if (result.Profile.Id != id || string.IsNullOrWhiteSpace(result.CsrfToken))
            throw new InvalidDataException("The server returned an invalid profile selection.");
        csrf = result.CsrfToken;
        if (UserName != id) ScreenCache = null;
        UserName = id;
        return result;
    }

    public async Task<ListenerProfile> CreateProfileAsync(string name, CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<ProfileResponse>(HttpMethod.Post, "/api/profiles", new { name }, cancellationToken)).Profile;

    public async Task<ListenerProfile> RenameProfileAsync(string name, CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<ProfileResponse>(HttpMethod.Patch, "/api/profile/name", new { name }, cancellationToken)).Profile;

    public async Task<ListenerPreferences> GetPreferencesAsync(CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<PreferencesResponse>(HttpMethod.Get, "/api/profile/preferences", cancellationToken: cancellationToken)).Preferences;

    public async Task<ListenerPreferences> SaveSpotifyStatusAsync(bool subscribed, CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<PreferencesResponse>(HttpMethod.Patch, "/api/profile/preferences", new { spotify_subscribed = subscribed }, cancellationToken)).Preferences;

    public async Task<ListenerPreferences> SavePreferencesAsync(ListenerPreferences preferences, CancellationToken cancellationToken = default, bool background = false)
    {
        if (!double.IsFinite(preferences.Volume) || preferences.Volume is < 0 or > 1) throw new ArgumentException("Volume must be between zero and one.");
        if (preferences.VolumeLevel is not ("loud" or "normal" or "quiet")) throw new ArgumentException("Choose Loud, Normal or Quiet volume level.");
        return (await RequestJsonAsync<PreferencesResponse>(HttpMethod.Patch, "/api/profile/preferences", new { listening_history_paused = preferences.ListeningHistoryPaused, volume_level = preferences.VolumeLevel, volume = preferences.Volume, shuffle = preferences.Shuffle, auto_dj = preferences.AutoDj, crossfade_seconds = preferences.CrossfadeSeconds, repeat_mode = preferences.RepeatMode }, cancellationToken, background)).Preferences;
    }

    public Task<T> RequestJsonAsync<T>(HttpMethod method, string path, object? body = null, CancellationToken cancellationToken = default, bool background = false) =>
        EndCancelledAsync(RequestAnswerAsync<T>(method, path, body, cancellationToken, background), cancellationToken);

    // Android ends a cancelled request with a network error of its own. On every device it ends as cancelled.
    private static async Task<T> EndCancelledAsync<T>(Task<T> request, CancellationToken cancellationToken)
    {
        try { return await request; }
        catch (Exception error) when (cancellationToken.IsCancellationRequested && error is not OperationCanceledException)
        {
            throw new OperationCanceledException(error.Message, error, cancellationToken);
        }
    }

    private async Task<T> RequestAnswerAsync<T>(HttpMethod method, string path, object? body, CancellationToken cancellationToken, bool background)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var cache = ScreenCache;
        var key = cache?.Key(method, path, body);
        if (key is not null && cache!.TryRead<T>(key, out var cached)) return cached;
        var revision = cache?.Revision ?? 0;
        using var measurement = MeasureRequest();
        using var response = await SendAsync(method, path, body is null ? null : JsonContent.Create(body, options: JsonOptions), cancellationToken, background: background, measurement: measurement);
        await EnsureSuccessAsync(response, cancellationToken, measurement);
        if (key is null) cache?.Written(method, path, body);
        var result = await ReadMeasuredJsonAsync<T>(response.Content, cancellationToken, measurement)
            ?? throw new InvalidDataException("The server returned no data.");
        if (key is not null && ReferenceEquals(cache, ScreenCache) && !cancellationToken.IsCancellationRequested)
            cache!.Store(key, result, revision);
        return result;
    }

    public async Task RequestJsonAsync(HttpMethod method, string path, object body, CancellationToken cancellationToken = default, bool background = false)
    {
        var cache = ScreenCache;
        using var response = await SendAsync(method, path, JsonContent.Create(body, options: JsonOptions), cancellationToken, background: background);
        await EnsureSuccessAsync(response, cancellationToken);
        cache?.Written(method, path, body);
    }

    public (Uri Uri, IReadOnlyDictionary<string, string> Headers) CreateMediaRequest(string path)
    {
        if (!Regex.IsMatch(path, "^/api/library/(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})/download$"))
            throw new ArgumentException("Media must use a saved FamilyHub recording.");
        var uri = ResolveUri(path);
        var header = cookies.GetCookieHeader(uri);
        return (uri, header.Length == 0 ? new Dictionary<string, string>() : new Dictionary<string, string> { ["Cookie"] = header });
    }

    private async Task<HttpResponseMessage> SendCoreAsync(HttpMethod method, string path, HttpContent? content,
        CancellationToken cancellationToken, long rangeStart, string? etag, string? ifNoneMatch, bool background, RequestMeasurement? measurement,
        bool reportFailure = true)
    {
        var uri = ResolveUri(path);
        for (var redirects = 0; redirects < 6; redirects++)
        {
            using var request = new HttpRequestMessage(method, uri) { Content = content };
            var profile = UserName;
            var trace = profile is null ? null : Guid.NewGuid().ToString("N");
            if (trace is not null) request.Headers.Add("X-FamilyHub-Trace-Id", trace);
            request.Headers.Add("Origin", ServerOrigin.GetLeftPart(UriPartial.Authority));
            if (background) request.Headers.Add(ActivityHeader, BackgroundActivity);
            var cookieHeader = cookies.GetCookieHeader(uri);
            if (cookieHeader.Length > 0) request.Headers.TryAddWithoutValidation("Cookie", cookieHeader);
            if (method != HttpMethod.Get && method != HttpMethod.Head && csrf is not null)
                request.Headers.Add("X-CSRFToken", csrf);
            if (ifNoneMatch is not null) request.Headers.TryAddWithoutValidation("If-None-Match", ifNoneMatch);
            if (rangeStart > 0)
            {
                request.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(rangeStart, null);
                request.Headers.IfRange = new System.Net.Http.Headers.RangeConditionHeaderValue(new System.Net.Http.Headers.EntityTagHeaderValue('"' + etag + '"'));
            }
            HttpResponseMessage response;
            try { response = await EndCancelledAsync(http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken), cancellationToken); }
            catch (HttpRequestException error)
            {
                if (reportFailure) ServerRequestFailed?.Invoke(this, error);
                throw;
            }
            finally { if (measurement is not null) measurement.BytesSent += ContentLength(content) ?? 0; }
            if (measurement is not null)
            {
                measurement.StatusCode = (int)response.StatusCode;
                measurement.ResponseLength = ContentLength(response.Content);
            }
            // Flask identifies its own responses, including errors from a single upstream service.
            if (reportFailure && response.StatusCode is (HttpStatusCode.BadGateway or HttpStatusCode.ServiceUnavailable or HttpStatusCode.GatewayTimeout)
                && !response.Headers.Contains("X-Content-Type-Options"))
                ServerRequestFailed?.Invoke(this, new HttpRequestException("The server did not respond.", null, response.StatusCode));
            if (response.RequestMessage?.RequestUri is { } actual) ResolveUri(actual.AbsoluteUri);
            if (profile is not null && trace is not null)
            {
                lock (feedbackRequests)
                {
                    if (feedbackRequests.Count >= 200) feedbackRequests.Dequeue();
                    feedbackRequests.Enqueue((profile, DateTimeOffset.UtcNow.ToUnixTimeSeconds(), trace));
                }
            }
            if (response.Headers.TryGetValues("Set-Cookie", out var setCookies))
                foreach (var cookie in setCookies) cookies.SetCookies(uri, cookie);
            if ((int)response.StatusCode is not (301 or 302 or 303 or 307 or 308)) return response;
            var location = response.Headers.Location;
            response.Dispose();
            if (location is null) throw new InvalidDataException("The server returned a redirect without a destination.");
            uri = ResolveUri(new Uri(uri, location).AbsoluteUri);
            if (method != HttpMethod.Get && method != HttpMethod.Head)
            {
                // Login's successful POST redirects to the home page. Other write redirects are refused.
                if (path != "/login" || (int)response.StatusCode is not (301 or 302 or 303))
                    throw new InvalidDataException("The server redirected a write request.");
                method = HttpMethod.Get; content = null;
            }
        }
        throw new InvalidDataException("The server redirected too many times.");
    }

    internal static async Task EnsureSuccessAsync(HttpResponseMessage response, CancellationToken cancellationToken,
        RequestMeasurement? measurement = null)
    {
        if (response.IsSuccessStatusCode) return;
        var message = response.StatusCode switch
        {
            HttpStatusCode.BadRequest => "The server rejected the request. Check your input and try again.",
            HttpStatusCode.Unauthorized => "Sign in to the server again. Your device downloads remain available.",
            HttpStatusCode.Forbidden => "This profile cannot perform that action. Check your access or switch profiles.",
            HttpStatusCode.Conflict => "The request conflicts with the server's current state. Try again.",
            HttpStatusCode.NotFound => "The requested item is unavailable. Refresh and try again.",
            HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable => "The server is busy. Wait a moment and try again.",
            HttpStatusCode.RequestTimeout or HttpStatusCode.GatewayTimeout => "The request timed out. Try again.",
            HttpStatusCode.RequestEntityTooLarge => "The file is too large. Choose a smaller file and try again.",
            HttpStatusCode.InsufficientStorage => "The server is out of storage. Free up space on the server and try again.",
            _ => "The server could not complete the request. Try again."
        };
        var staleSession = false;
        string? errorCode = null;
        if (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Forbidden or HttpStatusCode.NotFound
            or HttpStatusCode.Conflict or HttpStatusCode.RequestEntityTooLarge or HttpStatusCode.TooManyRequests
            or HttpStatusCode.BadGateway or HttpStatusCode.ServiceUnavailable or HttpStatusCode.InsufficientStorage
            && response.Content.Headers.ContentType?.MediaType == "application/json")
        {
            try
            {
                await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
                var buffer = new byte[4097];
                var length = await stream.ReadAtLeastAsync(buffer, buffer.Length, false, cancellationToken);
                if (measurement is not null) measurement.BytesRead = length;
                if (length < buffer.Length)
                {
                    using var body = JsonDocument.Parse(buffer.AsMemory(0, length));
                    if (body.RootElement.ValueKind == JsonValueKind.Object && body.RootElement.TryGetProperty("error", out var error)
                        && error.ValueKind == JsonValueKind.String && error.GetString() is { Length: > 0 and <= 512 } detail
                        && !detail.Any(char.IsControl)
                        && !Regex.IsMatch(detail, @"\b(?:HTTP(?:/\d+(?:\.\d+)?)?(?: status)?|status(?: code)?)\s*[:=]?\s*[45]\d{2}\b|^\s*[45]\d{2}\b", RegexOptions.IgnoreCase))
                        message = detail;
                    if (body.RootElement.ValueKind == JsonValueKind.Object && body.RootElement.TryGetProperty("code", out var code)
                        && code.ValueKind == JsonValueKind.String && code.GetString() is { Length: > 0 and <= 64 } value)
                        errorCode = value;
                    staleSession = response.StatusCode == HttpStatusCode.BadRequest && errorCode == "csrf";
                    if (staleSession) message = "Your session expired. Reconnect to your server and try again.";
                }
            }
            catch (JsonException) { }
            catch (IOException) { }
        }
        var retry = response.Headers.RetryAfter;
        var wait = retry?.Delta ?? (retry?.Date is { } retryAt ? retryAt - DateTimeOffset.UtcNow : (TimeSpan?)null);
        throw new FamilyHubApiException(message, (int)response.StatusCode, staleSession) { RetryAfter = wait, ErrorCode = errorCode };
    }

    private static string FindHtmlAttribute(string html, string tag, string key, string expected, string attribute)
    {
        foreach (Match element in Regex.Matches(html, "<" + tag + "\\b[^>]*>", RegexOptions.IgnoreCase))
        {
            var attrs = Regex.Matches(element.Value, "([\\w-]+)\\s*=\\s*([\"'])(.*?)\\2", RegexOptions.Singleline)
                .ToDictionary(m => m.Groups[1].Value.ToLowerInvariant(), m => WebUtility.HtmlDecode(m.Groups[3].Value));
            if (attrs.GetValueOrDefault(key) == expected && attrs.TryGetValue(attribute, out var value) && value.Length > 0)
                return value;
        }
        throw new InvalidDataException("The server did not return a FamilyHub sign-in token.");
    }

    public void Dispose() => http.Dispose();
    private sealed record ProfileResponse(ListenerProfile Profile);
    private sealed record PreferencesResponse(ListenerPreferences Preferences);
}
