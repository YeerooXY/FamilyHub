namespace FamilyHub.Client.Core;

/// <summary>Keeps the reason why an answer ended. Android reads the rest of a half-read answer before it closes it; on the app's own thread
/// it refuses that with an error, which would take the place of the first one. Closing stays on the thread that asks for it: two threads
/// that close the same Java object bring the whole app down.</summary>
internal sealed class QuietCloseHandler(HttpMessageHandler inner) : DelegatingHandler(inner)
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var response = await base.SendAsync(request, cancellationToken).ConfigureAwait(false);
        var content = new StreamContent(new Answer(await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false)));
        foreach (var header in response.Content.Headers.NonValidated) content.Headers.TryAddWithoutValidation(header.Key, header.Value);
        response.Content = content;
        return response;
    }

    private sealed class Answer(Stream source) : PassThroughStream(source)
    {
        protected override void Dispose(bool disposing)
        {
            if (disposing) try { Source.Dispose(); } catch (Exception) { }
        }
    }
}

/// <summary>A stream that is read from its start to its end, passed on as it is.</summary>
internal abstract class PassThroughStream(Stream source) : Stream
{
    protected Stream Source { get; } = source;
    public override bool CanRead => Source.CanRead;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() => throw new NotSupportedException();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override int Read(byte[] buffer, int offset, int count) => Source.Read(buffer, offset, count);
    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken token) =>
        ReadAsync(buffer.AsMemory(offset, count), token).AsTask();
    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default) => Source.ReadAsync(buffer, token);
}
