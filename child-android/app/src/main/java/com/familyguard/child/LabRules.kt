package com.familyguard.child

/** The virtual experiments: school formulas computed on the phone, so no AI and no internet. */
object LabRules {
    class Experiment(
        val group: String, val name: String, val about: String,
        val inputs: List<Triple<String, IntRange, Int>>, // label, range, starting value
        val question: String, val result: (List<Int>) -> String, val why: String,
    )

    private fun n(x: Double) = if (x == Math.rint(x)) x.toLong().toString() else String.format(java.util.Locale.US, "%.2f", x)

    fun distance(speed: Int, seconds: Int) = speed * seconds
    fun acceleration(force: Int, mass: Int) = force.toDouble() / mass
    fun current(volts: Int, ohms: Int) = volts.toDouble() / ohms
    fun fallEnergy(mass: Int, height: Int) = mass * 9.8 * height
    /** Thin converging lens: 1/f = 1/do + 1/di. Null when the object sits at the focus. */
    fun image(focal: Int, obj: Int): Double? = if (focal == obj) null else 1.0 / (1.0 / focal - 1.0 / obj)
    /** Water made from hydrogen and oxygen molecules: 2H2 + O2 -> 2H2O. Returns water, hydrogen left, oxygen left. */
    fun water(h2: Int, o2: Int): Triple<Int, Int, Int> {
        val pairs = minOf(h2 / 2, o2)
        return Triple(2 * pairs, h2 - 2 * pairs, o2 - pairs)
    }
    /** Punnett square for one gene: parents have 0, 1 or 2 dominant alleles. Percent of children showing the dominant trait. */
    fun dominantPercent(a: Int, b: Int) = (100 - (100 * (1 - a / 2.0) * (1 - b / 2.0))).toInt()
    /** A simple model: the slowest of light and carbon dioxide limits the plant. */
    fun photosynthesis(light: Int, co2: Int) = minOf(light, co2)

    val ALL = listOf(
        Experiment("Physics", "Motion", "A car moves at a steady speed.",
            listOf(Triple("Speed (m/s)", 1..30, 10), Triple("Time (s)", 1..60, 5)), "How far will it go?",
            { "Distance: ${distance(it[0], it[1])} m" }, "distance = speed × time"),
        Experiment("Physics", "Force", "You push a box on a smooth floor.",
            listOf(Triple("Force (N)", 1..100, 20), Triple("Mass (kg)", 1..50, 5)), "What happens to the speeding up if the box is heavier?",
            { "Acceleration: ${n(acceleration(it[0], it[1]))} m/s²" }, "acceleration = force ÷ mass"),
        Experiment("Physics", "Energy", "A stone is lifted and dropped.",
            listOf(Triple("Mass (kg)", 1..20, 2), Triple("Height (m)", 1..50, 10)), "Will twice the height give twice the energy?",
            { "Energy: ${n(fallEnergy(it[0], it[1]))} J" }, "energy = mass × 9.8 × height"),
        Experiment("Physics", "Electricity", "A battery and one resistor.",
            listOf(Triple("Voltage (V)", 1..24, 6), Triple("Resistance (Ω)", 1..100, 12)), "More resistance: more current or less?",
            { "Current: ${n(current(it[0], it[1]))} A" }, "current = voltage ÷ resistance"),
        Experiment("Physics", "Optics", "An object in front of a magnifying lens.",
            listOf(Triple("Focal length (cm)", 2..30, 10), Triple("Object distance (cm)", 1..90, 30)), "Where will the picture form?",
            { v -> image(v[0], v[1]).let { if (it == null) "No picture forms: the rays leave parallel." else if (it > 0) "Real, upside-down picture ${n(it)} cm behind the lens" else "Virtual, upright picture ${n(-it)} cm in front of the lens" } },
            "1/f = 1/object distance + 1/image distance"),
        Experiment("Chemistry", "Making water", "Hydrogen and oxygen molecules react.",
            listOf(Triple("Hydrogen molecules", 0..20, 6), Triple("Oxygen molecules", 0..20, 6)), "Which one will run out first?",
            { v -> water(v[0], v[1]).let { "Water molecules: ${it.first}. Left over: ${it.second} hydrogen, ${it.third} oxygen" } }, "2H₂ + O₂ → 2H₂O"),
        Experiment("Chemistry", "Atoms", "Build an atom from protons and neutrons.",
            listOf(Triple("Protons", 1..18, 6), Triple("Neutrons", 0..22, 6)), "Which number decides the element?",
            { v -> "${ELEMENTS[v[0] - 1]}: mass number ${v[0] + v[1]}, ${v[0]} electrons when neutral" }, "The number of protons decides the element."),
        Experiment("Biology", "Genetics", "Two parents and one gene. 2 means two strong (dominant) copies, 0 means none.",
            listOf(Triple("Strong copies, parent 1", 0..2, 1), Triple("Strong copies, parent 2", 0..2, 1)), "What share of children will show the strong trait?",
            { "Show the dominant trait: ${dominantPercent(it[0], it[1])}%" }, "Each parent passes one of its two copies at random."),
        Experiment("Biology", "Photosynthesis", "A plant gets light and carbon dioxide (a simple model).",
            listOf(Triple("Light", 0..10, 8), Triple("Carbon dioxide", 0..10, 4)), "Will more light help if carbon dioxide is low?",
            { "Food made: ${photosynthesis(it[0], it[1])} out of 10" }, "The thing in shortest supply limits photosynthesis."),
    )

    private val ELEMENTS = listOf("Hydrogen", "Helium", "Lithium", "Beryllium", "Boron", "Carbon", "Nitrogen", "Oxygen", "Fluorine", "Neon", "Sodium", "Magnesium", "Aluminium", "Silicon", "Phosphorus", "Sulfur", "Chlorine", "Argon")

    class Career(val name: String, val interest: String, val subjects: String, val study: String, val skills: String, val project: String)

    val INTERESTS = listOf("Helping people", "Building things", "Computers", "Nature", "Words and ideas", "Business")

    val CAREERS = listOf(
        Career("Doctor", "Helping people", "Biology, chemistry, English", "Medical degree at university", "Care, patience, careful thinking", "Make a first-aid poster."),
        Career("Nurse", "Helping people", "Biology, English", "Nursing diploma or degree", "Care, teamwork", "Keep a healthy-habits diary for a week."),
        Career("Teacher", "Helping people", "The subject you want to teach, English", "Teaching college or university", "Explaining, patience", "Teach a younger child one lesson."),
        Career("Civil engineer", "Building things", "Math, physics", "Engineering degree", "Planning, problem solving", "Build a paper bridge and test what it holds."),
        Career("Electrician", "Building things", "Physics, math", "Technical and vocational training", "Safety, practical work", "Draw the circuit of a torch."),
        Career("Software developer", "Computers", "Math, English", "Computer science degree or training, with many own projects", "Logic, patience", "Write a small quiz program."),
        Career("Cybersecurity specialist", "Computers", "Math, English", "Computing degree or certificates", "Careful thinking, honesty", "Write a guide to spotting scam messages."),
        Career("Agricultural scientist", "Nature", "Biology, chemistry", "Agriculture degree", "Observing, recording", "Compare two plants grown in different soil."),
        Career("Veterinarian", "Nature", "Biology, chemistry", "Veterinary degree", "Care for animals, observing", "Learn how one farm animal is kept healthy."),
        Career("Journalist", "Words and ideas", "English, Amharic or Oromo, history", "Journalism or language degree", "Writing, checking facts", "Write a short school news story."),
        Career("Lawyer", "Words and ideas", "Languages, history, civics", "Law degree", "Reading closely, arguing fairly", "Hold a friendly class debate."),
        Career("Entrepreneur", "Business", "Math, languages, economics", "Many paths: study, training, experience", "Planning, talking to people", "Plan a small stall and its budget."),
        Career("Accountant", "Business", "Math, economics", "Accounting degree or certificate", "Accuracy, honesty", "Track your family's pretend shopping budget."),
    )
}
