// Available in every runtime the engine targets (browsers, workers, Node ≥ 17, Deno);
// declared here so the engine can stay on the DOM-free ES lib.
declare function structuredClone<T>(value: T): T;
