namespace FamilyHub.Client.Core;

// The strategies of Shapes from newbie to expert, two for each level, with four boards each (docs/GAME-TRAINING.md). A search found the boards and
// TrainingChecks proves that each one needs its strategy.
// Each board: the solved layout ('#' a barrier, a digit a barrier with a number, '*' a ring, a small letter a square with a dot, A the piece the strategy is about), how each piece is
// turned in the tray, and a square or a piece that lies wrong at the start (turn, row, column).
public static partial class ShapesTraining
{
    public static readonly IReadOnlyList<TrainingStrategy> Strategies =
    [
        new("corners", 0, "Corners first", "Fill the board with every piece.", "Few pieces fit into a corner, so start there.",
        [
            "AAAAB/ACBBB/CCCBD/ECEDD/EEEDD|06053|",
            "DCCCC/DDDBC/EDBBB/EEABA/EEAAA|71146|",
            "ABBBB/AAACB/ADCCC/DDECE/DDEEE|67372|",
            "EEDAA/EDDDA/EEDBA/CCBBA/CCCBB|22632|"
        ]),
        new("turn-flip", 0, "Turn and flip", "Fill the board with every piece.", "Turn a piece all the way round. If it still does not fit, flip it and turn it again.",
        [
            "AAAA/A#BB/#BBB|43|",
            "BBBA/#BAA/C#AA/CCCC|471|",
            "B#CC/BBCC/AB#C/AAAA|631|",
            "ADDD/AAAB/CBBB/CC#B|5707|"
        ]),
        new("awkward", 1, "Awkward pieces first", "Fill the board with every piece.", "The piece with the fewest places goes first. The easy ones fill what is left.",
        [
            "BBBBC/BACCC/AAACD/EAEDD/EEEDD|00653|",
            "DCCCC/DDDAC/EDAAA/EEBAB/EEBBB|17146|",
            "BCCCC/BBBAC/BDAAA/DDEAE/DDEEE|36772|",
            "EEABB/EAAAB/EEACB/DDCCB/DDDCC|32262|"
        ]),
        new("edge", 1, "Along the edge", "Fill the board with every piece.", "A long straight piece cuts the middle apart. Put it along an edge.",
        [
            "BBBCC/BDCCC/BDDDD/AAAAA|0560|",
            "CBBBB/CDDDB/CCCDD/AAAAA|3503|",
            "DDDBB/DCDBB/CCCCB/AAAAA|7614|",
            "AAAAA/DDDDB/CDBBB/CCCCB|6613|"
        ]),
        new("gap", 2, "Count the gap", "Fill the board with every piece.", "Every piece covers five squares, so a smaller gap stays empty. Move the piece that makes it.",
        [
            "CAAAB/C#AAB/CCC#B/###BB|105|6,0,3",
            "#B##C/BBB#C/AB#CC/AAAAC|720|1,2,0",
            "AADDD/A#DDC/A#CCC/A##BC/#BBBB|4420|0,1,2",
            "DDBBB/DDBAB/CDAAA/CCCCA|4143|0,0,0"
        ]),
        new("barriers", 2, "Around the barriers", "Fill the board with every piece.", "Squares between barriers fit few pieces, so fill them early.",
        [
            "CCDDD/CCD##/CBDAA/#B#A#/BBBAA|7204|3,3",
            "CCCDE/CBDDE/CBD#E/BB#AE/#B#AA|35601|3,3",
            "AAEEE/AA#DE/##DDE/CCCD#/CBBB#|54210|1,1",
            "DDDDC/D#CCC/EEECB/#A#BB/AA#B#|55430|3,1"
        ]),
        new("passages", 3, "Narrow passages", "Fill the board with every piece.", "A passage one square wide has one way in. Find the piece that reaches its end.",
        [
            "DDCC#/DCCAA/DB#AA/DB##A/#BBB#|3737|3,4",
            "DDAAA/CDD#A/C####/CCBBB/CBB##|5005|1,4",
            "CDD#A/CDDAA/C##AB/C###B/C#BBB|5065|0,4",
            "AA##B/#A#BB/#DDDB/EE#CB/EECCC|66365|0,0"
        ]),
        new("two-as-one", 3, "Two pieces as one", "Fill the board with every piece.", "Two pieces that make a rectangle together are easy to place. Put them down as one.",
        [
            "AAAEE/ABAEE/BBBDD/CCCCD|33125|",
            "AABD/ABBD/AABD/CCCD|6211|",
            "CCCC/AABD/ABBD/AABD|5464|",
            "CAAAA/CABBB/CCDEE/CDDDE|14152|"
        ]),
        new("rings", 4, "Two dots at a ring", "Fill the board with every piece.", "Each ring needs the dots of two pieces next to it. Place those two first.",
        [
            "#CCCC/B#*eE/BBaAE/BDDAE/DDDAE|01011|",
            "EEBBB/EECCB/DeC#B/D*CCA/DaAAA|60336|",
            "CCCEE/CBBED/CBBDD/##b*D/AAAaD|17073|",
            "D#CAA/DCCA#/DECaB/EEc*B/EEBBB|37150|"
        ]),
        new("numbers", 4, "Numbers on barriers", "Fill the board with every piece.", "The number says how many different pieces touch the barrier. A 1 lies against a single piece, so start there.",
        [
            "BBBB/BAAA/BCA1/CCAA|160|",
            "DDDCA/BBCCA/BCCAA/BBC21|7033|",
            "1AAAA/AABCD/BBBCD/BECCD/EE3DD|45352|",
            "DDDDB/EEDBB/EEAAB/EE3AA/CCCA1|10107|"
        ]),
        new("colours", 4, "Light and dark squares", "Fill the board with every piece.", "The plus covers four squares of one colour and one of the other. Count both colours to see where its middle goes.",
        [
            "B##A#/B#AAA/BB#AC/BCCCC|356|",
            "C##A#/C#AAA/CC#AB/CBBBB|047|",
            "BBB##/CB#A#/CBAAA/CCCA#|672|",
            "#A#CC/AAA#C/#ABDC/BBBDC/#BDDD|6445|"
        ])
    ];
}
