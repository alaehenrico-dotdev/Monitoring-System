import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { name: "Pat" } }) }));
vi.mock("../components/PageHeader", () => ({ PageHeader: ({ title }: { title: string }) => <h2>{title}</h2> }));

import { MovementRolePage } from "./MovementRolePage";

describe("MovementRolePage", () => {
  it("shows an empty shell titled for the role", () => {
    render(<MovementRolePage role="DELIVERY_OUT" />);
    expect(screen.getByRole("heading", { name: "Delivery Out" })).toBeTruthy();
    expect(screen.getByText(/Nothing is available on this page yet/)).toBeTruthy();
  });
});
