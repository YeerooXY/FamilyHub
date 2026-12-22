namespace FamilyHub.Client.Core;

/// <summary>
/// Every exercise the app knows, one per line: group | category | id | name | equipment needed (comma separated) | flags | chain:rank | icon.
/// Flags: C compound, B bodyweight, H timed (its sets count seconds), L timed with a weight (carries). The icon is the movement drawing it shares with similar exercises
/// (an incline, decline, Smith or cable variant uses the same picture as the main lift); empty means the id itself.
/// </summary>
internal static class ExerciseData
{
    public const string Table = """
chest|press|bench-press|Bench press|barbell,bench|C||
chest|press|incline-barbell-press|Incline barbell press|barbell,bench|C||incline-press
chest|press|decline-barbell-press|Decline barbell press|barbell,bench|C||decline-press
chest|press|dumbbell-press|Dumbbell bench press|dumbbell,bench|CP||bench-press
chest|press|incline-press|Incline dumbbell press|dumbbell,bench|CP||
chest|press|decline-dumbbell-press|Decline dumbbell press|dumbbell,bench|CP||decline-press
chest|press|floor-press|Dumbbell floor press|dumbbell|CP||bench-press
chest|press|smith-bench-press|Smith machine bench press|smith,bench|C||bench-press
chest|press|smith-incline-press|Smith machine incline press|smith,bench|C||incline-press
chest|press|machine-chest-press|Machine chest press|machine|C||chest-press
chest|press|incline-machine-press|Incline machine press|machine|C||incline-press
chest|press|band-chest-press|Band chest press|bands|B||chest-press
chest|fly|chest-fly|Dumbbell fly|dumbbell,bench|P||
chest|fly|incline-fly|Incline dumbbell fly|dumbbell,bench|P||chest-fly
chest|fly|cable-fly|Cable fly|cable|||
chest|fly|low-cable-fly|Low-to-high cable fly|cable|||cable-fly
chest|fly|high-cable-fly|High-to-low cable fly|cable|||cable-fly
chest|fly|pec-deck|Pec deck|machine|||
chest|fly|dumbbell-pullover|Dumbbell pullover|dumbbell,bench|||pullover
chest|bodyweight|wall-push-up|Wall push-up||B|push:0|push-up-incline
chest|bodyweight|incline-push-up|Incline push-up||CB|push:1|push-up-incline
chest|bodyweight|knee-push-up|Knee push-up||CB|push:2|push-up
chest|bodyweight|push-up|Push-up||CB|push:3|
chest|bodyweight|decline-push-up|Decline push-up||CB|push:4|push-up
chest|bodyweight|archer-push-up|Archer push-up||CB|push:5|push-up
chest|bodyweight|ring-push-up|Ring push-up|rings|CB||push-up
chest|bodyweight|dip|Parallel bar dip|dip-bars|CB||dip
back|vertical|dead-hang|Dead hang|pullup-bar|BH|pull:1|pull-up
back|vertical|band-pull-up|Band-assisted pull-up|pullup-bar,bands|CB|pull:2|pull-up
back|vertical|negative-pull-up|Negative pull-up|pullup-bar|CB|pull:2|pull-up
back|vertical|pull-up|Pull-up|pullup-bar|CB|pull:3|
back|vertical|chin-up|Chin-up|pullup-bar|CB|pull:4|pull-up
back|vertical|assisted-pull-up|Assisted pull-up machine|machine|C||pull-up
back|vertical|lat-pulldown|Lat pulldown|machine|C||
back|vertical|cable-pulldown|Cable lat pulldown|cable|C||lat-pulldown
back|vertical|close-grip-pulldown|Close-grip pulldown|cable|C||lat-pulldown
back|vertical|straight-arm-pulldown|Straight-arm pulldown|cable|||straight-arm-pulldown
back|vertical|band-pulldown|Band pulldown|bands|B||lat-pulldown
back|row|barbell-row|Barbell row|barbell|C||
back|row|pendlay-row|Pendlay row|barbell|C||barbell-row
back|row|t-bar-row|T-bar row|barbell|C||barbell-row
back|row|dumbbell-row|Dumbbell row|dumbbell|C||single-arm-row
back|row|chest-supported-row|Chest-supported row|dumbbell,bench|CP||single-arm-row
back|row|seated-row|Seated cable row|cable|C||seated-row
back|row|single-arm-cable-row|Single-arm cable row|cable|C||seated-row
back|row|machine-row|Machine row|machine|C||seated-row
back|row|inverted-row|Ring row|rings|CB||inverted-row
back|row|band-row|Band row|bands|B||seated-row
back|row|doorway-row|Doorway row||CB||
back|row|reverse-snow-angel|Reverse snow angel||B||superman
back|hinge|deadlift|Deadlift|barbell|C||
back|hinge|trap-bar-deadlift|Trap bar deadlift|trap-bar|C||deadlift
back|hinge|rack-pull|Rack pull|barbell,rack|C||deadlift
back|hinge|kettlebell-deadlift|Kettlebell deadlift|kettlebell|C||deadlift
back|hinge|good-morning|Good morning|barbell|C||good-morning
back|hinge|back-extension|Back extension|machine|||back-extension
back|hinge|superman|Superman||BH||superman
back|traps|barbell-shrug|Barbell shrug|barbell|||shrug
back|traps|dumbbell-shrug|Dumbbell shrug|dumbbell|P||shrug
shoulders|press|overhead-press|Overhead press|barbell|C||
shoulders|press|push-press|Push press|barbell|C||overhead-press
shoulders|press|shoulder-press|Dumbbell shoulder press|dumbbell|CP||overhead-press
shoulders|press|seated-dumbbell-press|Seated dumbbell press|dumbbell,bench|CP||overhead-press
shoulders|press|landmine-press|Landmine press|barbell|C||overhead-press
shoulders|press|arnold-press|Arnold press|dumbbell|CP||overhead-press
shoulders|press|kettlebell-press|Kettlebell press|kettlebell|C||overhead-press
shoulders|press|smith-shoulder-press|Smith machine shoulder press|smith|C||overhead-press
shoulders|press|machine-shoulder-press|Machine shoulder press|machine|C||overhead-press
shoulders|press|pike-push-up|Pike push-up||CB||pike-push-up
shoulders|raise|lateral-raise|Lateral raise|dumbbell|P||
shoulders|raise|cable-lateral-raise|Cable lateral raise|cable|||lateral-raise
shoulders|raise|machine-lateral-raise|Machine lateral raise|machine|||lateral-raise
shoulders|raise|band-lateral-raise|Band lateral raise|bands|B||lateral-raise
shoulders|raise|front-raise|Front raise|dumbbell|||front-raise
shoulders|raise|lying-lateral-raise|Lying lateral raise|dumbbell,bench|||lateral-raise
shoulders|raise|incline-y-raise|Incline Y raise|dumbbell,bench|P||front-raise
shoulders|raise|plate-front-raise|Plate front raise|plates|||front-raise
shoulders|rear|rear-delt-fly|Rear delt fly|dumbbell|P||rear-fly
shoulders|rear|reverse-pec-deck|Reverse pec deck|machine|||rear-fly
shoulders|rear|face-pull|Face pull|cable|||
shoulders|rear|band-face-pull|Band face pull|bands|B||face-pull
shoulders|rear|band-pull-apart|Band pull-apart|bands|B||rear-fly
shoulders|rear|cuban-press|Cuban press|dumbbell|P||lateral-raise
shoulders|rear|upright-row|Upright row|barbell|||upright-row
arms|biceps|bicep-curl|Dumbbell curl|dumbbell|||
arms|biceps|hammer-curl|Hammer curl|dumbbell|||
arms|biceps|incline-curl|Incline dumbbell curl|dumbbell,bench|P||bicep-curl
arms|biceps|concentration-curl|Concentration curl|dumbbell|||bicep-curl
arms|biceps|barbell-curl|Barbell curl|barbell|||bicep-curl
arms|biceps|ez-bar-curl|EZ bar curl|ez-bar|||bicep-curl
arms|biceps|preacher-curl|Preacher curl|ez-bar,bench|||preacher-curl
arms|biceps|cable-curl|Cable curl|cable|||cable-curl
arms|biceps|band-curl|Band curl|bands|B||cable-curl
arms|biceps|zottman-curl|Zottman curl|dumbbell|||hammer-curl
arms|biceps|spider-curl|Spider curl|dumbbell,bench|||bicep-curl
arms|biceps|machine-curl|Biceps curl machine|machine|||bicep-curl
arms|triceps|tricep-extension|Overhead triceps extension|dumbbell|||
arms|triceps|skull-crusher|Skull crusher|ez-bar,bench|||skull-crusher
arms|triceps|close-grip-bench|Close-grip bench press|barbell,bench|C||bench-press
arms|triceps|cable-pushdown|Triceps pushdown|cable|||pushdown
arms|triceps|overhead-cable-extension|Overhead cable extension|cable|||tricep-extension
arms|triceps|band-pushdown|Band pushdown|bands|B||pushdown
arms|triceps|kickback|Triceps kickback|dumbbell|||kickback
arms|triceps|bench-dip|Bench dip|box|CB||bench-dip
arms|triceps|diamond-push-up|Diamond push-up||CB||push-up
arms|triceps|dumbbell-skull-crusher|Dumbbell skull crusher|dumbbell,bench|||skull-crusher
arms|triceps|machine-triceps|Triceps extension machine|machine|||pushdown
arms|forearms|wrist-curl|Wrist curl|dumbbell|||wrist-curl
arms|forearms|reverse-curl|Reverse curl|ez-bar|||bicep-curl
arms|forearms|farmer-carry|Farmer carry|dumbbell|CPHL||carry
arms|forearms|reverse-wrist-curl|Reverse wrist curl|dumbbell|||wrist-curl
arms|forearms|barbell-wrist-curl|Barbell wrist curl|barbell|||wrist-curl
arms|forearms|dumbbell-reverse-curl|Dumbbell reverse curl|dumbbell|||bicep-curl
arms|forearms|plate-pinch|Plate pinch hold|plates|H||carry
legs|quads|squat|Barbell squat|barbell,rack|C||
legs|quads|front-squat|Front squat|barbell,rack|C||squat
legs|quads|smith-squat|Smith machine squat|smith|C||squat
legs|quads|goblet-squat|Goblet squat|dumbbell|C||goblet-squat
legs|quads|kettlebell-squat|Kettlebell goblet squat|kettlebell|C||goblet-squat
legs|quads|leg-press|Leg press|legpress|C||
legs|quads|hack-squat|Hack squat|machine|C||leg-press
legs|quads|leg-extension|Leg extension|machine|||leg-extension
legs|quads|lunge|Dumbbell lunge|dumbbell|CP||
legs|quads|reverse-lunge|Reverse lunge|dumbbell|CP||lunge
legs|quads|step-up|Step-up|box|CB||step-up
legs|quads|box-jump|Box jump|box|CB||box-jump
legs|quads|sit-to-stand|Sit to stand||CB|squat:0|air-squat
legs|quads|air-squat|Bodyweight squat||CB|squat:1|air-squat
legs|quads|split-squat|Split squat||CB|squat:2|split-squat
legs|quads|bulgarian-split-squat|Bulgarian split squat||CB|squat:3|split-squat
legs|quads|jump-squat|Jump squat||CB|squat:4|box-jump
legs|quads|pistol-squat|Pistol squat|box|CB|squat:5|split-squat
legs|quads|wall-sit|Wall sit||BH||wall-sit
legs|hamstrings|romanian-deadlift|Romanian deadlift|barbell|C||
legs|hamstrings|dumbbell-rdl|Dumbbell Romanian deadlift|dumbbell|CP||romanian-deadlift
legs|hamstrings|leg-curl|Leg curl|machine|||
legs|hamstrings|seated-leg-curl|Seated leg curl|machine|||leg-curl
legs|hamstrings|kettlebell-swing|Kettlebell swing|kettlebell|C||kettlebell-swing
legs|glutes|hip-thrust|Barbell hip thrust|barbell,bench|C||
legs|glutes|machine-hip-thrust|Hip thrust machine|machine|C||hip-thrust
legs|glutes|glute-kickback-machine|Glute kickback machine|machine|||cable-kickback
legs|glutes|dumbbell-hip-thrust|Dumbbell hip thrust|dumbbell,bench|C||hip-thrust
legs|glutes|glute-bridge|Glute bridge||CB|bridge:0|glute-bridge
legs|glutes|single-leg-bridge|Single-leg glute bridge||CB|bridge:1|glute-bridge
legs|glutes|cable-kickback|Cable glute kickback|cable|||cable-kickback
legs|glutes|cable-pull-through|Cable pull-through|cable|C||cable-kickback
legs|glutes|hip-abduction|Hip abduction machine|machine|||hip-abduction
legs|glutes|hip-adduction|Hip adduction machine|machine|||hip-abduction
legs|glutes|banded-walk|Banded lateral walk|bands|B||hip-abduction
legs|glutes|donkey-kick|Donkey kick||B||cable-kickback
legs|calves|calf-raise|Calf raise||B||
legs|calves|standing-calf-raise|Standing calf raise machine|machine|||calf-raise
legs|calves|seated-calf-raise|Seated calf raise|machine|||calf-raise
legs|calves|dumbbell-calf-raise|Dumbbell calf raise|dumbbell|||calf-raise
core|abs|crunch|Crunch||B||
core|abs|reverse-crunch|Reverse crunch||B||crunch
core|abs|sit-up|Sit-up||B||sit-up
core|abs|v-up|V-up||B||sit-up
core|abs|bicycle-crunch|Bicycle crunch||B||bicycle
core|abs|cable-crunch|Cable crunch|cable|||crunch
core|abs|machine-crunch|Machine crunch|machine|||crunch
core|abs|lying-leg-raise|Lying leg raise||B||leg-raise
core|abs|hanging-knee-raise|Hanging knee raise|pullup-bar|B||leg-raise
core|abs|captains-chair|Knee raise station|machine|||leg-raise
core|abs|leg-raise|Hanging leg raise|pullup-bar|B||
core|abs|toes-to-bar|Toes to bar|pullup-bar|B||leg-raise
core|abs|ab-wheel|Ab wheel rollout|ab-wheel|B||
core|abs|hollow-hold|Hollow hold||BH||dead-bug
core|abs|flutter-kick|Flutter kick||B||leg-raise
core|stability|plank|Plank||BH|plank:1|
core|stability|side-plank|Side plank||BH|plank:2|side-plank
core|stability|dead-bug|Dead bug||B||
core|stability|bird-dog|Bird dog||B||dead-bug
core|stability|mountain-climber|Mountain climber||B||mountain-climber
core|stability|pallof-press|Pallof press|cable|||pallof-press
core|stability|band-pallof-press|Band Pallof press|bands|B||pallof-press
core|rotation|russian-twist|Russian twist||B||russian-twist
core|rotation|wood-chop|Cable wood chop|cable|||wood-chop
core|rotation|side-bend|Dumbbell side bend|dumbbell|||carry
core|rotation|medball-slam|Medicine ball slam|medball|C||slam
core|carry|suitcase-carry|Suitcase carry|kettlebell|CHL||carry
core|conditioning|burpee|Burpee||CB||burpee
core|conditioning|jump-rope|Jump rope|rope|BH||jump-rope
core|conditioning|battle-ropes|Battle ropes|battle-rope|BH||
""";
}
