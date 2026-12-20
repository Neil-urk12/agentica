import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { applyTheme, readThemeChoice, resolveTheme } from "./lib/theme";

// Applied before mount so the first paint already uses the saved choice.
applyTheme(resolveTheme(readThemeChoice()));

const target = document.getElementById("app");

if (!target) throw new Error("Application mount element is missing.");

mount(App, { target });
