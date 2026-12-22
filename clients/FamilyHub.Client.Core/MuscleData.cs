namespace FamilyHub.Client.Core;

/// <summary>
/// What each exercise trains and how strong an intermediate lifter is at it. One exercise per line:
/// id | standard | bodyweight share | muscle shares.
/// <list type="bullet">
/// <item>Standard: an intermediate man's one-rep max as a multiple of body weight, for the total load moved (per hand for
/// dumbbells and per side for single-arm cables). 0 means the exercise is not scored for strength: timed holds,
/// jumps and conditioning.</item>
/// <item>Bodyweight share: the part of the body weight the lift moves (push-up about 0.64, pull-up 1.0), added to any external
/// weight, so bodyweight sets can be scored too.</item>
/// <item>Muscle shares: percent of the work per muscle, summing to 100.</item>
/// </list>
/// The shares are estimates drawn from surface EMG and MRI studies of each lift: bench angles (Barnett 1995, Trebs 2010,
/// Lauver 2016), presses and flyes (Saeterbakken 2017, Solstad 2020), pull-ups, chin-ups and rows (Youdas 2010,
/// Lehman 2004, Fenwick 2009), shoulder raises (Campos 2020, Botton 2013), squats, hinges and hip thrusts (Schoenfeld 2010,
/// Contreras 2015, Andersen 2018), hamstring curls (Wright 1999, Maeo 2021), arms (Oliveira 2009, Boehler 2011) and
/// trunk (Escamilla 2006, Youdas 2008). Standards follow commonly published strength tables (intermediate level); women's
/// standards are about 60 percent of these for the upper body and 75 percent for the lower body.
/// </summary>
internal static class MuscleData
{
    public const string Table = """
bench-press|1.0|0|chest-mid 45, chest-upper 10, chest-lower 10, delt-front 15, triceps 20
incline-barbell-press|0.85|0|chest-upper 40, chest-mid 15, delt-front 25, triceps 20
decline-barbell-press|1.05|0|chest-lower 40, chest-mid 25, delt-front 10, triceps 25
dumbbell-press|0.37|0|chest-mid 45, chest-upper 12, chest-lower 10, delt-front 15, triceps 18
incline-press|0.32|0|chest-upper 42, chest-mid 15, delt-front 25, triceps 18
decline-dumbbell-press|0.38|0|chest-lower 42, chest-mid 25, delt-front 10, triceps 23
floor-press|0.35|0|chest-mid 40, chest-upper 8, chest-lower 7, delt-front 10, triceps 35
smith-bench-press|0.95|0|chest-mid 45, chest-upper 10, chest-lower 10, delt-front 15, triceps 20
smith-incline-press|0.8|0|chest-upper 40, chest-mid 15, delt-front 25, triceps 20
machine-chest-press|0.9|0|chest-mid 50, chest-upper 10, chest-lower 10, delt-front 12, triceps 18
incline-machine-press|0.75|0|chest-upper 42, chest-mid 15, delt-front 25, triceps 18
band-chest-press|0|0|chest-mid 45, chest-upper 10, chest-lower 10, delt-front 15, triceps 20
chest-fly|0.2|0|chest-mid 60, chest-upper 15, chest-lower 10, delt-front 15
incline-fly|0.17|0|chest-upper 55, chest-mid 20, delt-front 25
cable-fly|0.15|0|chest-mid 65, chest-upper 10, chest-lower 15, delt-front 10
low-cable-fly|0.12|0|chest-upper 60, chest-mid 20, delt-front 20
high-cable-fly|0.15|0|chest-lower 60, chest-mid 30, delt-front 10
pec-deck|0.6|0|chest-mid 70, chest-upper 10, chest-lower 10, delt-front 10
dumbbell-pullover|0.35|0|chest-lower 30, chest-mid 15, lats 35, triceps 15, abs 5
wall-push-up|0|0.25|chest-mid 45, chest-upper 10, chest-lower 10, delt-front 15, triceps 20
incline-push-up|0.77|0.45|chest-mid 40, chest-lower 15, chest-upper 5, delt-front 15, triceps 20, abs 5
knee-push-up|0.86|0.5|chest-mid 45, chest-upper 10, chest-lower 10, delt-front 15, triceps 20
push-up|1.1|0.64|chest-mid 40, chest-upper 10, chest-lower 10, delt-front 15, triceps 20, abs 5
decline-push-up|1.24|0.72|chest-upper 35, chest-mid 20, delt-front 22, triceps 18, abs 5
archer-push-up|1.05|0.8|chest-mid 45, chest-upper 10, chest-lower 10, delt-front 15, triceps 15, abs 5
ring-push-up|1.0|0.64|chest-mid 40, chest-upper 10, chest-lower 10, delt-front 15, triceps 15, abs 5, rotator-cuff 5
dip|1.45|0.95|chest-lower 35, chest-mid 10, triceps 40, delt-front 15
dead-hang|0|0|forearm-flexors 50, lats 30, rotator-cuff 20
band-pull-up|0|0.7|lats 50, biceps 15, brachialis 8, traps-mid 10, rhomboids 10, forearm-flexors 7
negative-pull-up|0|1.0|lats 50, biceps 12, brachialis 8, traps-mid 10, rhomboids 10, forearm-flexors 5, delt-rear 5
pull-up|1.35|1.0|lats 50, biceps 12, brachialis 8, traps-mid 10, rhomboids 10, forearm-flexors 5, delt-rear 5
chin-up|1.45|1.0|lats 45, biceps 22, brachialis 8, traps-mid 8, rhomboids 8, forearm-flexors 5, delt-rear 4
assisted-pull-up|0|1.0|lats 50, biceps 12, brachialis 8, traps-mid 10, rhomboids 10, forearm-flexors 5, delt-rear 5
lat-pulldown|0.85|0|lats 55, biceps 12, brachialis 6, traps-mid 10, rhomboids 10, delt-rear 7
cable-pulldown|0.85|0|lats 55, biceps 12, brachialis 6, traps-mid 10, rhomboids 10, delt-rear 7
close-grip-pulldown|0.85|0|lats 50, biceps 18, brachialis 8, traps-mid 10, rhomboids 9, delt-rear 5
straight-arm-pulldown|0.35|0|lats 70, triceps 10, delt-rear 10, abs 10
band-pulldown|0|0|lats 55, biceps 12, brachialis 6, traps-mid 10, rhomboids 10, delt-rear 7
barbell-row|0.9|0|lats 30, traps-mid 20, rhomboids 18, delt-rear 12, biceps 8, brachialis 4, lower-back 8
pendlay-row|0.85|0|lats 30, traps-mid 20, rhomboids 18, delt-rear 12, biceps 8, brachialis 4, lower-back 8
t-bar-row|0.9|0|lats 32, traps-mid 20, rhomboids 18, delt-rear 10, biceps 8, brachialis 4, lower-back 8
dumbbell-row|0.42|0|lats 40, traps-mid 15, rhomboids 15, delt-rear 12, biceps 10, brachialis 5, obliques 3
chest-supported-row|0.35|0|traps-mid 25, rhomboids 22, lats 25, delt-rear 15, biceps 9, brachialis 4
seated-row|0.85|0|lats 35, traps-mid 20, rhomboids 18, delt-rear 10, biceps 10, brachialis 5, lower-back 2
single-arm-cable-row|0.4|0|lats 40, traps-mid 17, rhomboids 15, delt-rear 10, biceps 10, brachialis 5, obliques 3
machine-row|0.85|0|lats 33, traps-mid 22, rhomboids 20, delt-rear 12, biceps 9, brachialis 4
inverted-row|0.93|0.6|lats 30, traps-mid 22, rhomboids 20, delt-rear 12, biceps 10, abs 6
band-row|0|0|lats 35, traps-mid 20, rhomboids 18, delt-rear 12, biceps 10, brachialis 5
doorway-row|0|0.35|lats 30, traps-mid 22, rhomboids 20, delt-rear 12, biceps 12, forearm-flexors 4
reverse-snow-angel|0|0|traps-mid 30, delt-rear 25, rhomboids 20, lower-back 15, rotator-cuff 10
deadlift|1.75|0|glute-max 22, hamstrings 18, lower-back 20, quads 12, traps-upper 8, lats 5, forearm-flexors 8, adductors 7
trap-bar-deadlift|1.8|0|quads 22, glute-max 22, hamstrings 14, lower-back 16, traps-upper 8, forearm-flexors 8, adductors 10
rack-pull|2.0|0|lower-back 25, glute-max 22, traps-upper 15, hamstrings 15, forearm-flexors 13, lats 10
kettlebell-deadlift|1.2|0|glute-max 25, hamstrings 18, quads 18, lower-back 17, forearm-flexors 8, adductors 7, traps-upper 7
good-morning|0.7|0|hamstrings 35, lower-back 30, glute-max 25, adductors 10
back-extension|0.95|0.55|lower-back 45, glute-max 30, hamstrings 25
superman|0|0|lower-back 60, glute-max 25, traps-mid 15
barbell-shrug|1.5|0|traps-upper 85, forearm-flexors 15
dumbbell-shrug|0.6|0|traps-upper 85, forearm-flexors 15
overhead-press|0.65|0|delt-front 40, delt-side 20, triceps 25, traps-upper 8, chest-upper 7
push-press|0.85|0|delt-front 35, delt-side 15, triceps 20, quads 15, glute-max 7, traps-upper 8
shoulder-press|0.27|0|delt-front 40, delt-side 22, triceps 23, traps-upper 8, chest-upper 7
seated-dumbbell-press|0.28|0|delt-front 42, delt-side 22, triceps 23, traps-upper 6, chest-upper 7
landmine-press|0.45|0|delt-front 40, chest-upper 25, triceps 20, delt-side 5, obliques 5, rotator-cuff 5
arnold-press|0.24|0|delt-front 40, delt-side 25, triceps 20, rotator-cuff 7, chest-upper 8
kettlebell-press|0.27|0|delt-front 40, delt-side 20, triceps 25, rotator-cuff 7, obliques 8
smith-shoulder-press|0.6|0|delt-front 42, delt-side 20, triceps 25, traps-upper 6, chest-upper 7
machine-shoulder-press|0.65|0|delt-front 42, delt-side 22, triceps 24, chest-upper 6, traps-upper 6
pike-push-up|0.82|0.55|delt-front 40, delt-side 15, triceps 30, chest-upper 10, traps-upper 5
lateral-raise|0.12|0|delt-side 70, delt-front 10, traps-upper 15, rotator-cuff 5
cable-lateral-raise|0.08|0|delt-side 72, delt-front 8, traps-upper 15, rotator-cuff 5
machine-lateral-raise|0.35|0|delt-side 75, delt-front 10, traps-upper 15
band-lateral-raise|0|0|delt-side 70, delt-front 10, traps-upper 15, rotator-cuff 5
front-raise|0.13|0|delt-front 70, chest-upper 15, delt-side 10, traps-upper 5
lying-lateral-raise|0.08|0|delt-side 75, delt-rear 10, rotator-cuff 15
incline-y-raise|0.06|0|traps-mid 40, delt-side 25, delt-rear 15, delt-front 10, rotator-cuff 10
plate-front-raise|0.25|0|delt-front 70, chest-upper 15, delt-side 10, traps-upper 5
rear-delt-fly|0.1|0|delt-rear 55, rhomboids 15, traps-mid 20, rotator-cuff 10
reverse-pec-deck|0.4|0|delt-rear 60, rhomboids 15, traps-mid 20, rotator-cuff 5
face-pull|0.4|0|delt-rear 40, rotator-cuff 25, traps-mid 20, rhomboids 10, biceps 5
band-face-pull|0|0|delt-rear 40, rotator-cuff 25, traps-mid 20, rhomboids 10, biceps 5
band-pull-apart|0|0|delt-rear 45, traps-mid 25, rhomboids 20, rotator-cuff 10
cuban-press|0.07|0|rotator-cuff 45, delt-side 20, delt-rear 15, traps-mid 10, traps-upper 10
upright-row|0.5|0|delt-side 40, traps-upper 30, delt-front 10, biceps 10, brachialis 5, forearm-flexors 5
bicep-curl|0.2|0|biceps 65, brachialis 20, forearm-flexors 15
hammer-curl|0.22|0|brachialis 45, biceps 25, forearm-flexors 15, forearm-extensors 15
incline-curl|0.15|0|biceps 75, brachialis 15, forearm-flexors 10
concentration-curl|0.17|0|biceps 72, brachialis 18, forearm-flexors 10
barbell-curl|0.5|0|biceps 65, brachialis 20, forearm-flexors 15
ez-bar-curl|0.48|0|biceps 60, brachialis 25, forearm-flexors 15
preacher-curl|0.4|0|biceps 65, brachialis 25, forearm-flexors 10
cable-curl|0.4|0|biceps 68, brachialis 20, forearm-flexors 12
band-curl|0|0|biceps 68, brachialis 20, forearm-flexors 12
zottman-curl|0.17|0|biceps 35, brachialis 30, forearm-extensors 25, forearm-flexors 10
spider-curl|0.15|0|biceps 75, brachialis 15, forearm-flexors 10
machine-curl|0.45|0|biceps 70, brachialis 20, forearm-flexors 10
tricep-extension|0.25|0|triceps 90, forearm-extensors 5, rotator-cuff 5
skull-crusher|0.4|0|triceps 92, forearm-extensors 8
close-grip-bench|0.85|0|triceps 45, chest-mid 30, chest-upper 5, delt-front 20
cable-pushdown|0.5|0|triceps 92, forearm-extensors 8
overhead-cable-extension|0.4|0|triceps 92, forearm-extensors 4, rotator-cuff 4
band-pushdown|0|0|triceps 92, forearm-extensors 8
kickback|0.1|0|triceps 85, delt-rear 10, forearm-extensors 5
bench-dip|0|0.7|triceps 60, delt-front 20, chest-lower 20
diamond-push-up|0.98|0.64|triceps 45, chest-mid 30, delt-front 15, abs 10
dumbbell-skull-crusher|0.15|0|triceps 92, forearm-extensors 8
machine-triceps|0.6|0|triceps 92, forearm-extensors 8
wrist-curl|0.25|0|forearm-flexors 100
reverse-curl|0.35|0|brachialis 40, forearm-extensors 40, biceps 20
farmer-carry|0.75|0|forearm-flexors 35, traps-upper 30, obliques 10, abs 10, glute-med 5, calves 5, quads 5
reverse-wrist-curl|0.15|0|forearm-extensors 100
barbell-wrist-curl|0.6|0|forearm-flexors 100
dumbbell-reverse-curl|0.15|0|brachialis 40, forearm-extensors 40, biceps 20
plate-pinch|0|0|forearm-flexors 80, forearm-extensors 20
squat|1.5|0|quads 45, glute-max 25, adductors 15, hamstrings 5, lower-back 7, calves 3
front-squat|1.2|0|quads 55, glute-max 18, adductors 12, abs 7, lower-back 5, calves 3
smith-squat|1.4|0|quads 50, glute-max 25, adductors 13, hamstrings 5, calves 7
goblet-squat|0.6|0|quads 50, glute-max 22, adductors 13, abs 10, calves 5
kettlebell-squat|0.6|0|quads 50, glute-max 22, adductors 13, abs 10, calves 5
leg-press|2.8|0|quads 55, glute-max 22, adductors 15, hamstrings 3, calves 5
hack-squat|1.6|0|quads 60, glute-max 20, adductors 12, calves 8
leg-extension|0.9|0|quads 100
lunge|1.7|0.8|quads 40, glute-max 30, glute-med 10, adductors 10, hamstrings 5, calves 5
reverse-lunge|1.7|0.8|glute-max 35, quads 38, glute-med 10, adductors 10, hamstrings 7
step-up|1.75|0.9|quads 40, glute-max 35, glute-med 12, hamstrings 5, calves 8
box-jump|0|0|quads 40, glute-max 30, calves 20, hamstrings 10
sit-to-stand|0|0.8|quads 55, glute-max 30, adductors 10, calves 5
air-squat|0|0.8|quads 55, glute-max 25, adductors 12, calves 8
split-squat|1.7|0.8|quads 45, glute-max 30, glute-med 10, adductors 10, calves 5
bulgarian-split-squat|1.85|0.85|quads 42, glute-max 33, glute-med 12, adductors 8, calves 5
jump-squat|0|0|quads 45, glute-max 30, calves 20, hamstrings 5
pistol-squat|1.2|0.9|quads 50, glute-max 25, glute-med 15, calves 5, abs 5
wall-sit|0|0|quads 85, glute-max 10, adductors 5
romanian-deadlift|1.3|0|hamstrings 45, glute-max 30, lower-back 15, adductors 5, forearm-flexors 5
dumbbell-rdl|0.5|0|hamstrings 45, glute-max 30, lower-back 15, adductors 5, forearm-flexors 5
leg-curl|0.7|0|hamstrings 90, calves 10
seated-leg-curl|0.8|0|hamstrings 92, calves 8
kettlebell-swing|0.5|0|glute-max 40, hamstrings 30, lower-back 15, abs 5, delt-front 5, forearm-flexors 5
hip-thrust|1.75|0|glute-max 60, hamstrings 15, quads 10, glute-med 10, adductors 5
machine-hip-thrust|1.6|0|glute-max 62, hamstrings 13, quads 10, glute-med 10, adductors 5
glute-kickback-machine|0.6|0|glute-max 75, hamstrings 15, glute-med 10
dumbbell-hip-thrust|0.6|0|glute-max 60, hamstrings 15, quads 10, glute-med 10, adductors 5
glute-bridge|1.2|0.3|glute-max 60, hamstrings 20, glute-med 10, adductors 5, abs 5
single-leg-bridge|0.6|0.3|glute-max 55, hamstrings 20, glute-med 20, abs 5
cable-kickback|0.15|0|glute-max 75, hamstrings 12, glute-med 13
cable-pull-through|0.6|0|glute-max 50, hamstrings 30, lower-back 15, adductors 5
hip-abduction|1.0|0|glute-med 80, glute-max 20
hip-adduction|1.0|0|adductors 100
banded-walk|0|0|glute-med 75, glute-max 20, quads 5
donkey-kick|0|0|glute-max 75, hamstrings 15, glute-med 10
calf-raise|1.7|1.0|calves 100
standing-calf-raise|1.5|0|calves 100
seated-calf-raise|1.0|0|calves 100
dumbbell-calf-raise|1.9|1.0|calves 100
crunch|0|0|abs 85, obliques 15
reverse-crunch|0|0|abs 85, obliques 15
sit-up|0|0|abs 70, obliques 15, quads 15
v-up|0|0|abs 75, obliques 10, quads 15
bicycle-crunch|0|0|abs 55, obliques 45
cable-crunch|0.7|0|abs 85, obliques 15
machine-crunch|0.7|0|abs 85, obliques 15
lying-leg-raise|0|0|abs 75, obliques 10, quads 15
hanging-knee-raise|0|0|abs 65, obliques 15, forearm-flexors 10, quads 10
captains-chair|0|0|abs 70, obliques 15, quads 15
leg-raise|0|0|abs 75, obliques 10, quads 15
toes-to-bar|0|0|abs 60, obliques 15, lats 10, forearm-flexors 10, quads 5
ab-wheel|0|0|abs 65, obliques 15, lats 15, delt-front 5
hollow-hold|0|0|abs 80, obliques 10, quads 10
flutter-kick|0|0|abs 70, quads 20, obliques 10
plank|0|0|abs 60, obliques 20, delt-front 10, glute-max 10
side-plank|0|0|obliques 65, glute-med 20, abs 15
dead-bug|0|0|abs 75, obliques 25
bird-dog|0|0|lower-back 45, glute-max 30, abs 15, delt-rear 10
mountain-climber|0|0|abs 45, quads 20, delt-front 20, obliques 15
pallof-press|0.25|0|obliques 65, abs 25, glute-med 10
band-pallof-press|0|0|obliques 65, abs 25, glute-med 10
russian-twist|0|0|obliques 70, abs 30
wood-chop|0.35|0|obliques 60, abs 20, delt-front 10, glute-max 10
side-bend|0.5|0|obliques 80, lower-back 20
medball-slam|0|0|abs 35, lats 25, obliques 15, delt-front 15, glute-max 10
suitcase-carry|0|0|obliques 45, forearm-flexors 30, traps-upper 15, glute-med 10
burpee|0|0|quads 25, chest-mid 20, delt-front 15, triceps 10, glute-max 15, abs 15
jump-rope|0|0|calves 65, quads 20, delt-front 15
battle-ropes|0|0|delt-front 35, delt-side 15, lats 15, abs 15, forearm-flexors 10, quads 10
""";
}
