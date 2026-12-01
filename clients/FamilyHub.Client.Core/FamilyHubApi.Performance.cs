using System.Diagnostics;
using System.Net.Http.Json;

namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi
{
    public event Action<FamilyHubApi, RequestPerformance>? RequestCompleted;

    private RequestMeasurement? MeasureRequest() => RequestCompleted is { } listener ? new(this, listener) : null;

    private Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, HttpContent? content,
        CancellationToken cancellationToken, long rangeStart = 0, string? etag = null, string? ifNoneMatch = null,
        bool background = false, RequestMeasurement? measurement = null)
    {
        if (measurement is null && RequestCompleted is null)
            return SendCoreAsync(method, path, content, cancellationToken, rangeStart, etag, ifNoneMatch, background, null);
        return SendMeasuredAsync(method, path, content, cancellationToken, rangeStart, etag, ifNoneMatch, background, measurement);
    }

    private async Task<HttpResponseMessage> SendMeasuredAsync(HttpMethod method, string path, HttpContent? content,
        CancellationToken cancellationToken, long rangeStart, string? etag, string? ifNoneMatch, bool background, RequestMeasurement? measurement)
    {
        using var atHeaders = measurement is null ? MeasureRequest() : null;
        var measured = measurement ?? atHeaders;
        if (measured is not null) { measured.Method = method; measured.Path = path; }
        try { return await SendCoreAsync(method, path, content, cancellationToken, rangeStart, etag, ifNoneMatch, background, measured); }
        catch
        {
            if (measured is not null) measured.Failed = true;
            throw;
        }
    }

    private static long? ContentLength(HttpContent? content)
    {
        try { return content?.Headers.ContentLength; }
        catch (Exception) { return null; }
    }

    internal sealed class RequestMeasurement(FamilyHubApi api, Action<FamilyHubApi, RequestPerformance> listener) : IDisposable
    {
        private readonly long started = Stopwatch.GetTimestamp();
        public HttpMethod? Method;
        public string Path = "";
        public int StatusCode;
        public long BytesSent, BytesRead;
        public long? ResponseLength;
        public bool Failed;

        public void Dispose()
        {
            if (Method is not { } method) return;
            Method = null;
            try
            {
                var elapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
                var route = PerformanceSummary.RouteTemplate(method.Method, Path);
                listener(api, new(method, route, StatusCode, elapsed, BytesSent, ResponseLength ?? BytesRead, Failed || StatusCode >= 500));
            }
            catch (Exception) { }
        }
    }

    private static async Task<string> ReadMeasuredStringAsync(HttpContent content, CancellationToken token, RequestMeasurement? measurement)
    {
        try { return await content.ReadAsStringAsync(token); }
        catch
        {
            if (measurement is not null) measurement.Failed = true;
            throw;
        }
        finally
        {
            if (measurement is not null && measurement.ResponseLength is null)
                measurement.BytesRead = ContentLength(content) ?? 0;
        }
    }

    private static async Task<T?> ReadMeasuredJsonAsync<T>(HttpContent content, CancellationToken token, RequestMeasurement? measurement)
    {
        try
        {
            if (measurement is null || measurement.ResponseLength is not null)
                return await content.ReadFromJsonAsync<T>(JsonOptions, token);
            // Count the existing JSON stream without buffering it or changing its character encoding.
            using var counted = new StreamContent(new MeasuredStream(await content.ReadAsStreamAsync(token), measurement));
            if (content.Headers.ContentType is { } type) counted.Headers.ContentType = type;
            return await counted.ReadFromJsonAsync<T>(JsonOptions, token);
        }
        catch
        {
            if (measurement is not null) measurement.Failed = true;
            throw;
        }
    }

    private sealed class MeasuredStream(Stream stream, RequestMeasurement measurement) : Stream
    {
        public override bool CanRead => stream.CanRead;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        public override int Read(byte[] buffer, int offset, int count)
        {
            var read = stream.Read(buffer, offset, count);
            measurement.BytesRead += read;
            return read;
        }

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken token) =>
            ReadAsync(buffer.AsMemory(offset, count), token).AsTask();

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
        {
            var read = await stream.ReadAsync(buffer, token);
            measurement.BytesRead += read;
            return read;
        }
    }
}
