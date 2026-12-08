/**
 * @jest-environment node
 */
// A read-only team MEMBER sees the client's onboarding answers but can't change or save them.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("@/actions/portal", () => ({ savePortalOnboardingAnswers: jest.fn() }));
jest.mock("sonner", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

import { PortalOnboardingForm } from "../PortalOnboardingForm";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import type { ProjectFormsView } from "@/lib/onboarding/forms";

const forms: ProjectFormsView = {
  projectId: "p1",
  projectName: "Client",
  services: [],
  completion: { completedSections: 0, totalSections: 1, pct: 0 },
  groups: [
    {
      code: "GENERAL",
      label: "General",
      packageLabel: null,
      steps: [
        {
          key: "basics",
          title: "Business basics",
          status: "IN_PROGRESS",
          fields: [{ key: "phone", label: "Phone", type: "text", value: "555" }],
        },
      ],
    },
  ] as unknown as ProjectFormsView["groups"],
};

const render = (props: Partial<React.ComponentProps<typeof PortalOnboardingForm>> = {}) =>
  renderToStaticMarkup(React.createElement(PortalOnboardingForm, { clientId: "c1", forms, ...props }));

it("read-only: the fields sit in a disabled fieldset, no Save button, and the read-only note shows", () => {
  const html = render({ readOnly: true });
  expect(html).toMatch(/<fieldset[^>]*disabled/);
  expect(html).not.toContain(">Save<");
  expect(html).toContain(TEAM_READ_ONLY);
  expect(html).toContain("555");
});

it("editable by default: Save shows and nothing is disabled", () => {
  const html = render();
  expect(html).not.toMatch(/<fieldset[^>]*disabled/);
  expect(html).toContain("Save");
  expect(html).not.toContain(TEAM_READ_ONLY);
});
