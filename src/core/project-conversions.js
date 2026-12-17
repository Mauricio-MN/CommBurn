import { CommBurnTypeError } from "./i18n.js";
export const PROJECT_FORMAT = "commburn-project";
export const CURRENT_PROJECT_VERSION = 5;
export const PROJECT_VERSION_TOLERANCES = Object.freeze({
    // v1 envelopes carry no units field; coordinates were always millimetres.
    1: "project.correction.unitsMm",
    // v2 text has no fontWeight/fontStyle; it reads as normal weight/style.
    2: "project.correction.textStyleNormal",
    // v3 predates pattern fill algorithms; existing algorithms keep meaning.
    3: "project.correction.patternFillAlgorithms",
    // v4 text has no horizontal stretch; it reads as 1, the font's own proportions.
    4: "project.correction.textStretch"
});
const CONVERSIONS = new Map([
    [1, (project) => ({
            ...project,
            version: 2,
            units: "mm"
        })],
    // Text gained optional weight and style; older text omits them and reads as normal.
    [2, (project) => ({
            ...project,
            version: 3
        })],
    [3, (project) => ({
            ...project,
            version: 4
        })],
    // Text gained an independent horizontal stretch; older text omits it and keeps its proportions.
    [4, (project) => ({
            ...project,
            version: 5
        })]
]);
function unsupportedProject(project) {
    return new CommBurnTypeError("project.unsupportedFormat", { version: project?.version }, { message: "Unknown CommBurn project format or unsupported version" });
}
function assertSupportedEnvelope(project) {
    if (project?.format !== PROJECT_FORMAT || !project.document
        || !Number.isInteger(project.version) || project.version < 1
        || project.version > CURRENT_PROJECT_VERSION) {
        throw unsupportedProject(project);
    }
    // Only v1 may omit units, and only because they were always millimetres.
    // A declared non-mm unit is not a known tolerance of any version: refuse
    // instead of reinterpreting the geometry.
    if (project.units !== undefined && project.units !== "mm") {
        throw unsupportedProject(project);
    }
}
// The known corrections opening this envelope would apply, one per version
// step, in order. Empty for a current-version file. Throws the same
// unsupported-format error as conversion for unknown/future envelopes, so
// callers can ask the user before anything is corrected or loaded.
export function inspectProjectCorrections(project) {
    assertSupportedEnvelope(project);
    const corrections = [];
    for (let version = project.version; version < CURRENT_PROJECT_VERSION; version += 1) {
        const code = PROJECT_VERSION_TOLERANCES[version];
        if (!code)
            throw unsupportedProject(project);
        corrections.push({ fromVersion: version, toVersion: version + 1, code });
    }
    return corrections;
}
export function convertProjectEnvelope(project) {
    assertSupportedEnvelope(project);
    let converted = project;
    while (converted.version < CURRENT_PROJECT_VERSION) {
        const conversion = CONVERSIONS.get(converted.version);
        if (!conversion)
            throw unsupportedProject(converted);
        const next = conversion(converted);
        if (next.version !== converted.version + 1)
            throw unsupportedProject(converted);
        converted = next;
    }
    if (converted.version === CURRENT_PROJECT_VERSION && converted.units !== "mm") {
        throw unsupportedProject(converted);
    }
    return converted;
}
