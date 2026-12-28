import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { I18nProvider } from "@/i18n";
import { CourseProvider } from "@/courses/CourseProvider";
import { VocabularyProvider } from "@/vocabulary/VocabularyProvider";
import { GrammarProvider } from "@/grammar/GrammarProvider";
import { ProgressProvider } from "@/progress/ProgressProvider";
import { AuthProvider } from "@/auth/AuthContext";
import { CurriculumProvider } from "@/curriculum/CurriculumProvider";
import { XpProvider } from "@/xp/XpProvider";
import { initTheme } from "@/theme";
import { initUnlockAll } from "@/dev/unlockAll";
import { UnlockAllBadge } from "@/dev/UnlockAllBadge";
// Kroje z paczki aplikacji (bez Google Fonts); przeglądarka pobiera tylko potrzebne zestawy znaków.
import "@fontsource/corben/700.css";
import "@fontsource/karla/400.css";
import "@fontsource/karla/500.css";
import "@fontsource/karla/700.css";
import "@fontsource/alegreya/500.css";
import "@fontsource/alegreya/700.css";
import "@fontsource/alegreya/500-italic.css";
import "./styles.css";

initUnlockAll();
initTheme();

/**
 * Kolejność providerów jest znacząca: słownik i postęp zależą od aktywnego kursu.
 */
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <I18nProvider>
        <AuthProvider>
          <CourseProvider>
            <VocabularyProvider>
              <GrammarProvider>
                <ProgressProvider>
                  <XpProvider>
                    <CurriculumProvider>
                      <App />
                      <UnlockAllBadge />
                    </CurriculumProvider>
                  </XpProvider>
                </ProgressProvider>
              </GrammarProvider>
            </VocabularyProvider>
          </CourseProvider>
        </AuthProvider>
      </I18nProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
