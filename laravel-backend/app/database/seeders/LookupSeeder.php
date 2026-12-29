<?php

namespace Database\Seeders;

use App\Models\BlockType;
use App\Models\Category;
use App\Models\Muscle;
use App\Models\MuscleGroup;
use App\Models\VisibilityType;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class LookupSeeder extends Seeder
{
    public function run(): void
    {
        $this->seedVisibilityTypes();
        $this->seedCategories();
        $this->seedBlockTypes();
        $this->seedMuscleGroups();
        $this->seedMuscles();
    }

    private function seedVisibilityTypes(): void
    {
        $types = ['public', 'private', 'unlisted'];

        foreach ($types as $type) {
            VisibilityType::firstOrCreate(['name' => $type]);
        }
    }

    private function seedCategories(): void
    {
        $categories = ['primary', 'secondary', 'stabilizer'];

        foreach ($categories as $category) {
            Category::firstOrCreate(['name' => $category]);
        }
    }

    private function seedBlockTypes(): void
    {
        // IDs 1-4 are preserved for historical commits. IDs 2-4 are renamed to
        // match the expanded vocabulary's title-case convention. ID 1
        // (straight_set) is kept as-is — not part of the expanded vocabulary
        // but still a valid historical row. IDs 5+ are the expanded vocabulary;
        // the generic "Block" (id=5) is marked is_default=true.
        $types = [
            ['id' => 1, 'name' => 'straight_set', 'is_default' => false],
            ['id' => 2, 'name' => 'Superset', 'is_default' => false],
            ['id' => 3, 'name' => 'Circuit', 'is_default' => false],
            ['id' => 4, 'name' => 'AMRAP', 'is_default' => false],
            ['id' => 5, 'name' => 'Block', 'is_default' => true],
            ['id' => 6, 'name' => 'Tri-set', 'is_default' => false],
            ['id' => 7, 'name' => 'Giant set', 'is_default' => false],
            ['id' => 8, 'name' => 'Compound set', 'is_default' => false],
            ['id' => 9, 'name' => 'Antagonist superset', 'is_default' => false],
            ['id' => 10, 'name' => 'Drop set', 'is_default' => false],
            ['id' => 11, 'name' => 'Rest-pause', 'is_default' => false],
            ['id' => 12, 'name' => 'Cluster set', 'is_default' => false],
            ['id' => 13, 'name' => 'Mechanical drop set', 'is_default' => false],
            ['id' => 14, 'name' => 'Reverse pyramid', 'is_default' => false],
            ['id' => 15, 'name' => 'Pyramid', 'is_default' => false],
            ['id' => 16, 'name' => 'Back-off set', 'is_default' => false],
            ['id' => 17, 'name' => 'EMOM', 'is_default' => false],
            ['id' => 18, 'name' => 'Tabata', 'is_default' => false],
            ['id' => 19, 'name' => 'Warmup', 'is_default' => false],
            ['id' => 20, 'name' => 'Cooldown', 'is_default' => false],
        ];

        foreach ($types as $type) {
            BlockType::updateOrCreate(
                ['id' => $type['id']],
                ['name' => $type['name'], 'is_default' => $type['is_default']]
            );
        }

        // Advance the sequence past the explicit IDs so subsequent inserts
        // (test factories, manual seeding) allocate fresh IDs cleanly.
        $maxId = max(array_column($types, 'id'));
        DB::statement("SELECT setval(pg_get_serial_sequence('block_types', 'id'), ?)", [$maxId]);
    }

    private function seedMuscleGroups(): void
    {
        // ~16 anatomical groups. `svg_region_id` maps each group to a body
        // heatmap SVG path. Deep / stabilizer-only groups (e.g. Adductors
        // when viewed from the front; they're largely hidden) still get a
        // region id but the SVG may render them subtly. Nullable is reserved
        // for groups that have no meaningful projection onto the body image.
        $groups = [
            ['name' => 'Chest', 'latin_name' => 'pectoralis', 'svg_region_id' => 'chest'],
            ['name' => 'Upper Back', 'latin_name' => 'dorsum superius', 'svg_region_id' => 'upper_back'],
            ['name' => 'Lats', 'latin_name' => 'latissimus', 'svg_region_id' => 'lats'],
            ['name' => 'Lower Back', 'latin_name' => 'dorsum inferius', 'svg_region_id' => 'lower_back'],
            ['name' => 'Shoulders', 'latin_name' => 'deltoideus', 'svg_region_id' => 'shoulders'],
            ['name' => 'Biceps', 'latin_name' => 'flexores brachii', 'svg_region_id' => 'biceps'],
            ['name' => 'Triceps', 'latin_name' => 'extensores brachii', 'svg_region_id' => 'triceps'],
            ['name' => 'Forearms', 'latin_name' => 'antebrachium', 'svg_region_id' => 'forearms'],
            ['name' => 'Abs', 'latin_name' => 'abdominis anterior', 'svg_region_id' => 'abs'],
            ['name' => 'Obliques', 'latin_name' => 'obliqui abdominis', 'svg_region_id' => 'obliques'],
            ['name' => 'Quads', 'latin_name' => 'quadriceps femoris', 'svg_region_id' => 'quads'],
            ['name' => 'Hamstrings', 'latin_name' => 'ischiocrurales', 'svg_region_id' => 'hamstrings'],
            ['name' => 'Glutes', 'latin_name' => 'glutei', 'svg_region_id' => 'glutes'],
            ['name' => 'Adductors', 'latin_name' => 'adductores', 'svg_region_id' => 'adductors'],
            ['name' => 'Calves', 'latin_name' => 'surae', 'svg_region_id' => 'calves'],
            ['name' => 'Neck', 'latin_name' => 'cervix', 'svg_region_id' => 'neck'],
        ];

        foreach ($groups as $i => $group) {
            MuscleGroup::firstOrCreate(
                ['name' => $group['name']],
                [
                    'latin_name' => $group['latin_name'],
                    'display_name' => $group['name'] . ' (' . $group['latin_name'] . ')',
                    'svg_region_id' => $group['svg_region_id'],
                    'sort_order' => $i,
                ]
            );
        }
    }

    private function seedMuscles(): void
    {
        // Atomic muscle taxonomy. Every row follows the
        // "English name (latin scientific name)" display format, enforced via
        // the accessor on the Muscle model (and the DB column is pre-cached).
        //
        // Groupings follow the muscle_groups taxonomy. Forearms get heavy
        // detail (grip-training users), layered core muscles get their own
        // entries. Final count lands in the 100-150 band.
        $muscles = [
            // Chest
            ['group' => 'Chest', 'name' => 'Upper chest', 'latin' => 'pectoralis major clavicular head'],
            ['group' => 'Chest', 'name' => 'Middle chest', 'latin' => 'pectoralis major sternal head'],
            ['group' => 'Chest', 'name' => 'Lower chest', 'latin' => 'pectoralis major costal head'],
            ['group' => 'Chest', 'name' => 'Pec minor', 'latin' => 'pectoralis minor'],
            ['group' => 'Chest', 'name' => 'Serratus anterior', 'latin' => 'serratus anterior'],
            ['group' => 'Chest', 'name' => 'Subclavius', 'latin' => 'subclavius'],

            // Upper Back
            ['group' => 'Upper Back', 'name' => 'Upper traps', 'latin' => 'trapezius superior'],
            ['group' => 'Upper Back', 'name' => 'Middle traps', 'latin' => 'trapezius medius'],
            ['group' => 'Upper Back', 'name' => 'Lower traps', 'latin' => 'trapezius inferior'],
            ['group' => 'Upper Back', 'name' => 'Rhomboid major', 'latin' => 'rhomboideus major'],
            ['group' => 'Upper Back', 'name' => 'Rhomboid minor', 'latin' => 'rhomboideus minor'],
            ['group' => 'Upper Back', 'name' => 'Levator scapulae', 'latin' => 'levator scapulae'],
            ['group' => 'Upper Back', 'name' => 'Teres major', 'latin' => 'teres major'],
            ['group' => 'Upper Back', 'name' => 'Teres minor', 'latin' => 'teres minor'],
            ['group' => 'Upper Back', 'name' => 'Infraspinatus', 'latin' => 'infraspinatus'],
            ['group' => 'Upper Back', 'name' => 'Supraspinatus', 'latin' => 'supraspinatus'],
            ['group' => 'Upper Back', 'name' => 'Subscapularis', 'latin' => 'subscapularis'],
            ['group' => 'Upper Back', 'name' => 'Serratus posterior superior', 'latin' => 'serratus posterior superior'],

            // Lats
            ['group' => 'Lats', 'name' => 'Latissimus dorsi', 'latin' => 'latissimus dorsi'],
            ['group' => 'Lats', 'name' => 'Thoracolumbar fascia', 'latin' => 'fascia thoracolumbalis'],

            // Lower Back
            ['group' => 'Lower Back', 'name' => 'Iliocostalis', 'latin' => 'iliocostalis'],
            ['group' => 'Lower Back', 'name' => 'Longissimus', 'latin' => 'longissimus'],
            ['group' => 'Lower Back', 'name' => 'Spinalis', 'latin' => 'spinalis'],
            ['group' => 'Lower Back', 'name' => 'Multifidus', 'latin' => 'multifidi'],
            ['group' => 'Lower Back', 'name' => 'Quadratus lumborum', 'latin' => 'quadratus lumborum'],
            ['group' => 'Lower Back', 'name' => 'Serratus posterior inferior', 'latin' => 'serratus posterior inferior'],
            ['group' => 'Lower Back', 'name' => 'Interspinales', 'latin' => 'interspinales'],
            ['group' => 'Lower Back', 'name' => 'Intertransversarii', 'latin' => 'intertransversarii'],
            ['group' => 'Lower Back', 'name' => 'Rotatores', 'latin' => 'rotatores'],

            // Shoulders
            ['group' => 'Shoulders', 'name' => 'Front delts', 'latin' => 'deltoideus anterior'],
            ['group' => 'Shoulders', 'name' => 'Side delts', 'latin' => 'deltoideus lateralis'],
            ['group' => 'Shoulders', 'name' => 'Rear delts', 'latin' => 'deltoideus posterior'],
            ['group' => 'Shoulders', 'name' => 'Coracobrachialis', 'latin' => 'coracobrachialis'],

            // Biceps
            ['group' => 'Biceps', 'name' => 'Biceps long head', 'latin' => 'biceps brachii caput longum'],
            ['group' => 'Biceps', 'name' => 'Biceps short head', 'latin' => 'biceps brachii caput breve'],
            ['group' => 'Biceps', 'name' => 'Brachialis', 'latin' => 'brachialis'],
            ['group' => 'Biceps', 'name' => 'Brachioradialis', 'latin' => 'brachioradialis'],

            // Triceps
            ['group' => 'Triceps', 'name' => 'Triceps long head', 'latin' => 'triceps brachii caput longum'],
            ['group' => 'Triceps', 'name' => 'Triceps lateral head', 'latin' => 'triceps brachii caput laterale'],
            ['group' => 'Triceps', 'name' => 'Triceps medial head', 'latin' => 'triceps brachii caput mediale'],
            ['group' => 'Triceps', 'name' => 'Anconeus', 'latin' => 'anconeus'],

            // Forearms — layered detail for grip training
            ['group' => 'Forearms', 'name' => 'Pronator teres', 'latin' => 'pronator teres'],
            ['group' => 'Forearms', 'name' => 'Flexor carpi radialis', 'latin' => 'flexor carpi radialis'],
            ['group' => 'Forearms', 'name' => 'Palmaris longus', 'latin' => 'palmaris longus'],
            ['group' => 'Forearms', 'name' => 'Flexor carpi ulnaris', 'latin' => 'flexor carpi ulnaris'],
            ['group' => 'Forearms', 'name' => 'Flexor digitorum superficialis', 'latin' => 'flexor digitorum superficialis'],
            ['group' => 'Forearms', 'name' => 'Flexor digitorum profundus', 'latin' => 'flexor digitorum profundus'],
            ['group' => 'Forearms', 'name' => 'Flexor pollicis longus', 'latin' => 'flexor pollicis longus'],
            ['group' => 'Forearms', 'name' => 'Pronator quadratus', 'latin' => 'pronator quadratus'],
            ['group' => 'Forearms', 'name' => 'Extensor carpi radialis longus', 'latin' => 'extensor carpi radialis longus'],
            ['group' => 'Forearms', 'name' => 'Extensor carpi radialis brevis', 'latin' => 'extensor carpi radialis brevis'],
            ['group' => 'Forearms', 'name' => 'Extensor digitorum', 'latin' => 'extensor digitorum'],
            ['group' => 'Forearms', 'name' => 'Extensor digiti minimi', 'latin' => 'extensor digiti minimi'],
            ['group' => 'Forearms', 'name' => 'Extensor carpi ulnaris', 'latin' => 'extensor carpi ulnaris'],
            ['group' => 'Forearms', 'name' => 'Supinator', 'latin' => 'supinator'],
            ['group' => 'Forearms', 'name' => 'Abductor pollicis longus', 'latin' => 'abductor pollicis longus'],
            ['group' => 'Forearms', 'name' => 'Extensor pollicis brevis', 'latin' => 'extensor pollicis brevis'],
            ['group' => 'Forearms', 'name' => 'Extensor pollicis longus', 'latin' => 'extensor pollicis longus'],
            ['group' => 'Forearms', 'name' => 'Extensor indicis', 'latin' => 'extensor indicis'],

            // Abs
            ['group' => 'Abs', 'name' => 'Upper rectus abdominis', 'latin' => 'rectus abdominis superior'],
            ['group' => 'Abs', 'name' => 'Lower rectus abdominis', 'latin' => 'rectus abdominis inferior'],
            ['group' => 'Abs', 'name' => 'Transverse abdominis', 'latin' => 'transversus abdominis'],
            ['group' => 'Abs', 'name' => 'Pyramidalis', 'latin' => 'pyramidalis'],

            // Obliques
            ['group' => 'Obliques', 'name' => 'External obliques', 'latin' => 'obliquus externus abdominis'],
            ['group' => 'Obliques', 'name' => 'Internal obliques', 'latin' => 'obliquus internus abdominis'],

            // Quads
            ['group' => 'Quads', 'name' => 'Rectus femoris', 'latin' => 'rectus femoris'],
            ['group' => 'Quads', 'name' => 'Vastus lateralis', 'latin' => 'vastus lateralis'],
            ['group' => 'Quads', 'name' => 'Vastus medialis', 'latin' => 'vastus medialis'],
            ['group' => 'Quads', 'name' => 'Vastus intermedius', 'latin' => 'vastus intermedius'],
            ['group' => 'Quads', 'name' => 'Articularis genus', 'latin' => 'articularis genus'],

            // Hamstrings
            ['group' => 'Hamstrings', 'name' => 'Biceps femoris long head', 'latin' => 'biceps femoris caput longum'],
            ['group' => 'Hamstrings', 'name' => 'Biceps femoris short head', 'latin' => 'biceps femoris caput breve'],
            ['group' => 'Hamstrings', 'name' => 'Semitendinosus', 'latin' => 'semitendinosus'],
            ['group' => 'Hamstrings', 'name' => 'Semimembranosus', 'latin' => 'semimembranosus'],

            // Glutes
            ['group' => 'Glutes', 'name' => 'Gluteus maximus', 'latin' => 'gluteus maximus'],
            ['group' => 'Glutes', 'name' => 'Gluteus medius', 'latin' => 'gluteus medius'],
            ['group' => 'Glutes', 'name' => 'Gluteus minimus', 'latin' => 'gluteus minimus'],
            ['group' => 'Glutes', 'name' => 'Tensor fasciae latae', 'latin' => 'tensor fasciae latae'],
            ['group' => 'Glutes', 'name' => 'Piriformis', 'latin' => 'piriformis'],
            ['group' => 'Glutes', 'name' => 'Obturator internus', 'latin' => 'obturator internus'],
            ['group' => 'Glutes', 'name' => 'Obturator externus', 'latin' => 'obturator externus'],
            ['group' => 'Glutes', 'name' => 'Gemellus superior', 'latin' => 'gemellus superior'],
            ['group' => 'Glutes', 'name' => 'Gemellus inferior', 'latin' => 'gemellus inferior'],
            ['group' => 'Glutes', 'name' => 'Quadratus femoris', 'latin' => 'quadratus femoris'],

            // Adductors (includes hip flexor deep muscles)
            ['group' => 'Adductors', 'name' => 'Adductor magnus', 'latin' => 'adductor magnus'],
            ['group' => 'Adductors', 'name' => 'Adductor longus', 'latin' => 'adductor longus'],
            ['group' => 'Adductors', 'name' => 'Adductor brevis', 'latin' => 'adductor brevis'],
            ['group' => 'Adductors', 'name' => 'Gracilis', 'latin' => 'gracilis'],
            ['group' => 'Adductors', 'name' => 'Pectineus', 'latin' => 'pectineus'],
            ['group' => 'Adductors', 'name' => 'Sartorius', 'latin' => 'sartorius'],
            ['group' => 'Adductors', 'name' => 'Iliacus', 'latin' => 'iliacus'],
            ['group' => 'Adductors', 'name' => 'Psoas major', 'latin' => 'psoas major'],
            ['group' => 'Adductors', 'name' => 'Psoas minor', 'latin' => 'psoas minor'],

            // Calves — lower leg including shin
            ['group' => 'Calves', 'name' => 'Gastrocnemius medial head', 'latin' => 'gastrocnemius caput mediale'],
            ['group' => 'Calves', 'name' => 'Gastrocnemius lateral head', 'latin' => 'gastrocnemius caput laterale'],
            ['group' => 'Calves', 'name' => 'Soleus', 'latin' => 'soleus'],
            ['group' => 'Calves', 'name' => 'Plantaris', 'latin' => 'plantaris'],
            ['group' => 'Calves', 'name' => 'Tibialis anterior', 'latin' => 'tibialis anterior'],
            ['group' => 'Calves', 'name' => 'Tibialis posterior', 'latin' => 'tibialis posterior'],
            ['group' => 'Calves', 'name' => 'Peroneus longus', 'latin' => 'peroneus longus'],
            ['group' => 'Calves', 'name' => 'Peroneus brevis', 'latin' => 'peroneus brevis'],
            ['group' => 'Calves', 'name' => 'Flexor hallucis longus', 'latin' => 'flexor hallucis longus'],
            ['group' => 'Calves', 'name' => 'Flexor digitorum longus', 'latin' => 'flexor digitorum longus'],
            ['group' => 'Calves', 'name' => 'Extensor hallucis longus', 'latin' => 'extensor hallucis longus'],
            ['group' => 'Calves', 'name' => 'Extensor digitorum longus', 'latin' => 'extensor digitorum longus'],
            ['group' => 'Calves', 'name' => 'Popliteus', 'latin' => 'popliteus'],

            // Neck
            ['group' => 'Neck', 'name' => 'Sternocleidomastoid', 'latin' => 'sternocleidomastoideus'],
            ['group' => 'Neck', 'name' => 'Splenius capitis', 'latin' => 'splenius capitis'],
            ['group' => 'Neck', 'name' => 'Splenius cervicis', 'latin' => 'splenius cervicis'],
            ['group' => 'Neck', 'name' => 'Scalenes', 'latin' => 'scaleni'],
            ['group' => 'Neck', 'name' => 'Longus capitis', 'latin' => 'longus capitis'],
            ['group' => 'Neck', 'name' => 'Longus colli', 'latin' => 'longus colli'],
            ['group' => 'Neck', 'name' => 'Suboccipitals', 'latin' => 'suboccipitales'],
            ['group' => 'Neck', 'name' => 'Semispinalis capitis', 'latin' => 'semispinalis capitis'],
            ['group' => 'Neck', 'name' => 'Semispinalis cervicis', 'latin' => 'semispinalis cervicis'],
        ];

        $groupIdsByName = MuscleGroup::all()->keyBy('name')->map(fn ($g) => $g->id)->all();

        $perGroupCounter = [];
        foreach ($muscles as $m) {
            $groupId = $groupIdsByName[$m['group']]
                ?? throw new \RuntimeException("Unknown muscle group: {$m['group']}");

            $perGroupCounter[$groupId] = ($perGroupCounter[$groupId] ?? -1) + 1;

            // Reaudit Features 01–09 / L5: key on (name, muscle_group_id) so
            // two groups with an anatomically-duplicate muscle name don't
            // silently drop the second seed row. The Postgres unique index
            // `muscles_name_muscle_group_id_unique` (see
            // 2026_03_23_120000_create_lookup_tables.php) pins the invariant
            // at the DB layer — this firstOrCreate key is belt-and-suspenders
            // so the seeder surfaces the right intent.
            Muscle::firstOrCreate(
                ['name' => $m['name'], 'muscle_group_id' => $groupId],
                [
                    'latin_name' => $m['latin'],
                    'display_name' => $m['name'] . ' (' . $m['latin'] . ')',
                    'sort_order' => $perGroupCounter[$groupId],
                ]
            );
        }
    }
}
