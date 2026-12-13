import js from "@eslint/js";
import globals from "globals";

export default [
  {
    ignores: ["node_modules/**", "dist/**", "www/**", "android/**", ".tools/**"]
  },
  js.configs.recommended,
  {
    files: ["**/*.js", "**/*.mjs", "**/*.cjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node
      }
    },
    rules: {
      eqeqeq: ["warn", "smart"],
      "no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_"
        }
      ],
      // Intentional empty catch blocks (localStorage and dispose guards).
      "no-empty": ["error", { allowEmptyCatch: true }],
      // Debt from the hygiene phase, kept visible as warnings instead of
      // blocking: filename sanitization needs the control-character range,
      // two defensive default assignments in app.js are overwritten in
      // branches, and attaching `cause` in machine error paths is a
      // behaviour-adjacent change that belongs in its own reviewed change.
      "no-control-regex": "warn",
      "no-useless-assignment": "warn",
      "preserve-caught-error": "warn"
    }
  },
  {
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs"
    }
  },
  {
    // Classic web workers that load a library with importScripts.
    files: ["src/ui/image-trace-worker.js"],
    languageOptions: {
      sourceType: "script",
      globals: {
        ...globals.worker,
        ImageTracer: "readonly"
      }
    }
  }
];
