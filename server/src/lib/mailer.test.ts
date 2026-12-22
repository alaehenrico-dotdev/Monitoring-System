import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: send }) } }));
vi.mock("../config/env", () => ({ env: { mail: { user: "u", pass: "p", from: "f", host: "h", port: 465 } } }));
vi.mock("../utils/resilience", () => ({ sleep: async () => {} }));

import { sendMail } from "./mailer";

const mail = { to: "someone@example.com", subject: "s", text: "t" };
const failure = (command: string) => Object.assign(new Error("smtp"), { command });
beforeEach(() => {
  send.mockReset();
});

describe("sendMail", () => {
  it("tries once more when the mail server could not be reached", async () => {
    send.mockRejectedValueOnce(failure("CONN")).mockResolvedValueOnce({});
    await sendMail(mail);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("never sends again once the message may have gone out", async () => {
    send.mockRejectedValue(failure("DATA"));
    await expect(sendMail(mail)).rejects.toThrow("smtp");
    expect(send).toHaveBeenCalledTimes(1);
  });
});
