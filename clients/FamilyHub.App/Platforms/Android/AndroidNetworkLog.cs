using System.Collections.Concurrent;
using Android.Content;
using Android.Net;

namespace FamilyHub.App;

/// <summary>
/// Records when the phone's default network and its VPN appear or drop (8 Dec 2026: the phone lost its Tailscale route
/// about two minutes after the screen locked, and nothing showed whether Wi-Fi, the VPN or the server went first).
/// Events wait here until the session attaches a sink, then travel as app reports in the "network" area.
/// </summary>
internal static class AndroidNetworkLog
{
    private static readonly ConcurrentQueue<(string Event, string? Code)> early = new();
    private static Action<string, string?>? sink;
    private static Callback? defaultCallback, vpnCallback;

    public static void Start(Context context)
    {
        try
        {
            if (context.GetSystemService(Context.ConnectivityService) is not ConnectivityManager manager) return;
            defaultCallback = new Callback(manager, vpn: false);
            manager.RegisterDefaultNetworkCallback(defaultCallback);
            vpnCallback = new Callback(manager, vpn: true);
            var request = new NetworkRequest.Builder()
                .AddTransportType(TransportType.Vpn)
                .RemoveCapability(NetCapability.NotVpn)
                .Build();
            if (request is not null) manager.RegisterNetworkCallback(request, vpnCallback);
        }
        catch (Exception)
        {
            // Diagnostics never stop the app from starting.
        }
    }

    /// <summary>Connects the log to the session's report queue and hands over the events recorded before it existed.</summary>
    public static void Attach(Action<string, string?> report)
    {
        sink = report;
        while (early.TryDequeue(out var item)) report(item.Event, item.Code);
    }

    private static void Record(string @event, string? code)
    {
        if (sink is { } report) report(@event, code);
        else if (early.Count < 50) early.Enqueue((@event, code));
    }

    private sealed class Callback(ConnectivityManager manager, bool vpn) : ConnectivityManager.NetworkCallback
    {
        private string? transport;

        public override void OnAvailable(Network network)
        {
            var kind = Transport(manager, network);
            if (vpn) { Record("vpn_available", null); return; }
            Record(transport is null ? "network_available" : "network_changed", kind);
            transport = kind;
        }

        public override void OnLost(Network network)
        {
            if (vpn) { Record("vpn_lost", null); return; }
            Record("network_lost", transport);
            transport = null;
        }

        public override void OnBlockedStatusChanged(Network network, bool blocked)
        {
            // Android blocks a network for an app in Doze or when background data is restricted.
            Record(blocked ? (vpn ? "vpn_blocked" : "network_blocked") : (vpn ? "vpn_unblocked" : "network_unblocked"), null);
        }
    }

    private static string Transport(ConnectivityManager manager, Network network)
    {
        try
        {
            var caps = manager.GetNetworkCapabilities(network);
            if (caps is null) return "unknown";
            if (caps.HasTransport(TransportType.Vpn)) return "vpn";
            if (caps.HasTransport(TransportType.Wifi)) return "wifi";
            if (caps.HasTransport(TransportType.Cellular)) return "cellular";
            if (caps.HasTransport(TransportType.Ethernet)) return "ethernet";
            return "other";
        }
        catch (Exception) { return "unknown"; }
    }
}
