using System.Net;
using System.Security.Cryptography;

namespace FamilyHub.Client.Core;

/// <summary>
/// Downloads an app update into a partial file that survives the app closing. The next attempt asks the server only for the
/// missing bytes, and the whole file is checked against the published size and digest before it is used.
/// </summary>
public static class UpdateDownload
{
    /// <summary>The partial file's name for one package: the same release always continues the same file.</summary>
    public static string PartialName(AppRelease release) => "download-" + release.Sha256 + ".partial";

    /// <summary>
    /// Completes <paramref name="partial"/> and verifies it. <paramref name="open"/> opens the package from a byte offset.
    /// A failed check empties the file, so the next attempt starts over; any other failure keeps it for the next attempt.
    /// </summary>
    public static async Task CompleteAsync(string partial, AppRelease release, Func<long, CancellationToken, Task<HttpResponseMessage>> open,
        Action<int> progress, CancellationToken token)
    {
        if (!PublicAppReleases.ValidPackage(release.Sha256, release.Size)) throw new InvalidDataException("The update download has an unexpected size.");
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(partial))!);
        // Taking over from the download in the background opens the file right after it was written.
        await using var output = HeldFile.Again(() => new FileStream(partial, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 81920, useAsync: true));
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[81920];
        var have = output.Length > release.Size ? 0 : output.Length;
        // Hash what is already saved, so the final check covers the whole file and not only this session's bytes.
        output.Position = 0;
        for (long read = 0; read < have;)
        {
            var count = await output.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, have - read)), token);
            if (count == 0) { have = read; break; }
            hash.AppendData(buffer.AsSpan(0, count));
            read += count;
        }
        if (have < release.Size)
        {
            using var response = await open(have, token);
            if (have > 0 && response.StatusCode != HttpStatusCode.PartialContent)
            {
                // The server sent the whole file instead of the rest: start the file again.
                have = 0;
                hash.GetHashAndReset();
            }
            else if (response.StatusCode == HttpStatusCode.PartialContent &&
                (response.Content.Headers.ContentRange is not { From: { } from, Length: { } total } || from != have || total != release.Size))
                throw new InvalidDataException("The update download has an unexpected size.");
            response.EnsureSuccessStatusCode();
            if (response.Content.Headers.ContentLength is long length && length != release.Size - have)
                throw new InvalidDataException("The update download has an unexpected size.");
            output.SetLength(have);
            output.Position = have;
            await using var input = await response.Content.ReadAsStreamAsync(token);
            var lastPercent = -1;
            int count;
            while ((count = await input.ReadAsync(buffer, token)) != 0)
            {
                have += count;
                if (have > release.Size) { Discard(output); throw new InvalidDataException("The update exceeds its published size."); }
                hash.AppendData(buffer.AsSpan(0, count));
                await output.WriteAsync(buffer.AsMemory(0, count), token);
                var percent = (int)(100 * have / release.Size);
                if (percent != lastPercent) { progress(percent); lastPercent = percent; }
            }
            await output.FlushAsync(token);
        }
        if (have != release.Size || Convert.ToHexStringLower(hash.GetHashAndReset()) != release.Sha256)
        {
            Discard(output);
            throw new InvalidDataException("The update failed its integrity check. Try downloading it again.");
        }
        progress(100);
    }

    private static void Discard(FileStream output) => output.SetLength(0);
}
