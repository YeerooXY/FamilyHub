using System.Diagnostics;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>Keeps one quiet request open at the server, so that a press on another device is collected at once instead of with the next
/// check-in. Without it (an older server, no place left, a lost connection) the check-ins go on collecting every press.</summary>
public sealed class PlaybackBell(MusicSession session, Func<TimeSpan, CancellationToken, Task>? delay = null)
{
    private readonly Func<TimeSpan, CancellationToken, Task> delay = delay ?? Task.Delay;
    private CancellationTokenSource? running;

    /// <summary>Listens while other devices can reach this one.</summary>
    public void Listen(bool listen)
    {
        if (listen) { if (running is null) _ = WaitAsync(running = new()); return; }
        if (running is not { } stopping) return;
        running = null;
        try { stopping.Cancel(); } catch (ObjectDisposedException) { }
    }

    private async Task WaitAsync(CancellationTokenSource lifetime)
    {
        using (lifetime)
        {
            var token = lifetime.Token;
            var failures = 0;
            try
            {
                while (!token.IsCancellationRequested)
                {
                    var asked = Stopwatch.GetTimestamp();
                    var pause = TimeSpan.FromSeconds(2);
                    if (session.Connected && session.Api is { } api)
                        try
                        {
                            var rang = await api.WaitForPressAsync(session.DeviceId, token);
                            failures = 0;
                            if (rang == true && ReferenceEquals(api, session.Api)) await session.RequestPlaybackCheckInAsync();
                            // Answers that come at once every time must not turn into a stream of requests.
                            pause = rang is null ? TimeSpan.FromMinutes(1) : rang == true ? TimeSpan.FromMilliseconds(250)
                                : Stopwatch.GetElapsedTime(asked) < TimeSpan.FromSeconds(1) ? TimeSpan.FromSeconds(2) : TimeSpan.Zero;
                        }
                        catch (FamilyHubApiException error) when (error.StatusCode is 404 or 405) { pause = TimeSpan.FromMinutes(10); }
                        catch (Exception) when (!token.IsCancellationRequested) { pause = TimeSpan.FromSeconds(Math.Min(60, 2 << Math.Min(failures++, 5))); }
                    if (pause > TimeSpan.Zero) await delay(pause, token);
                }
            }
            // Closing the open request can fail in its own way; nobody waits for its answer any more.
            catch (Exception) when (token.IsCancellationRequested) { }
            catch (Exception error) { session.Report("playback", "bell_failed", error); }
            finally { if (ReferenceEquals(running, lifetime)) running = null; }
        }
    }
}
