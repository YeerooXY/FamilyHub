using FamilyHub.App.Components;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace MusicPopupHost;

public sealed class CardioFixture : ComponentBase
{
    [Inject] public TreadmillSession Treadmill { get; set; } = null!;

    protected override Task OnInitializedAsync() => Treadmill.ConnectAsync("fixture-treadmill");

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        builder.OpenComponent<CardioBuilderView>(0);
        builder.CloseComponent();
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/fixture/cardio/entries/{kind}", (string kind) => Results.Json(FitnessStoreFixture.List(kind)));
        app.MapPost("/fixture/cardio/weights", () =>
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            FitnessStoreFixture.Put(new string('a', 32), $$$"""{"kind":"weighin","at":{{{now - 100}}},"data":{"kg":65}}""");
            FitnessStoreFixture.Put(new string('b', 32), $$$"""{"kind":"weighin","at":{{{now - 50}}},"data":{"kg":79}}""");
        });
    }
}
