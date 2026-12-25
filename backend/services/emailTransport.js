"use strict";

const { createHash } = require("node:crypto");

const escape = s =>
    String(s ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));

const header = s =>
    String(s ?? "")
        .replace(/[\r\n\x00-\x1f\x7f]/g, " ")
        .trim()
        .slice(0, 100);

const validEmail = s =>
    typeof s === "string" &&
    s.length <= 254 &&
    /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(s);

function config(env = process.env) {

    const key = env.DOSELY_RESEND_API_KEY?.trim();
    const from = env.DOSELY_MAIL_FROM?.trim();

    return {
        ready: !!key && validEmail(from),
        key,
        from
    };
}

class MailError extends Error {

    constructor(code, retry = false) {
        super(code);
        this.code = code;
        this.retry = retry;
    }
}

function payload(
    workspace,
    email,
    subject,
    sections,
    cfg = config()
) {

    if (!cfg.ready) {
        throw new MailError(
            "Provider not configured",
            true
        );
    }

    if (!validEmail(email)) {
        throw new MailError(
            "Invalid verified recipient"
        );
    }

    const business =
        String(workspace ?? "").trim() ||
        "Your business";

    const title = header(subject);

    const invitation =
        title === "Employee invitation";

    const sender = invitation
        ? "Dosely Team"
        : "Dosely Reports";

    const subjectLine = header(
        title + " — " + header(business)
    );

    const text =
        sender + "\n" +
        business + "\n\n" +
        title + "\n\n" +
        sections.map(
            ([heading, rows]) =>
                heading + "\n" + rows.join("\n")
        ).join("\n\n") +
        "\n\nPowered by Dosely.";

    const content = sections.map(
        ([heading, rows]) => `

        <tr>
            <td style="
                padding:22px 0;
                border-top:1px solid #dce7e4;
            ">

                <h2 style="
                    margin:0 0 12px;
                    color:#163b35;
                    font-size:17px;
                    line-height:1.4;
                ">
                    ${escape(heading)}
                </h2>

                ${rows.map(row => `

                    <p style="
                        margin:0 0 10px;
                        color:#344d47;
                        font-size:14px;
                        line-height:1.65;
                        overflow-wrap:anywhere;
                        white-space:pre-wrap;
                    ">
                        ${escape(row)}
                    </p>

                `).join("")}

            </td>
        </tr>

    `).join("");

    const html = `

<!doctype html>

<html lang="en">

<head>

    <meta charset="utf-8">

    <meta
        name="viewport"
        content="width=device-width, initial-scale=1.0"
    >

</head>

<body style="
    margin:0;
    padding:0;
    background-color:#edf3f1;
    font-family:Arial,Helvetica,sans-serif;
    color:#163b35;
">

    <table
        role="presentation"
        width="100%"
        cellspacing="0"
        cellpadding="0"
        border="0"
        style="background-color:#edf3f1;"
    >

        <tr>

            <td
                align="center"
                style="padding:24px 12px;"
            >

                <table
                    role="presentation"
                    width="100%"
                    cellspacing="0"
                    cellpadding="0"
                    border="0"
                    style="
                        max-width:600px;
                        background-color:#ffffff;
                        border:1px solid #d6e4df;
                        border-radius:14px;
                        overflow:hidden;
                    "
                >

                    <!-- DOSELY BRAND HEADER -->

                    <tr>

                        <td
                            bgcolor="#0b7467"
                            style="
                                padding:24px;
                                color:#ffffff;
                            "
                        >

                            <table
                                role="presentation"
                                cellspacing="0"
                                cellpadding="0"
                                border="0"
                            >

                                <tr>

                                    <td
                                        align="center"
                                        bgcolor="#e3f4ee"
                                        width="44"
                                        height="44"
                                        style="
                                            border-radius:10px;
                                            color:#0b7467;
                                            font-size:24px;
                                            font-weight:bold;
                                        "
                                    >
                                        D.
                                    </td>

                                    <td style="
                                        padding-left:12px;
                                        color:#ffffff;
                                        font-size:24px;
                                        font-weight:bold;
                                    ">
                                        Dosely
                                    </td>

                                </tr>

                            </table>

                            <p style="
                                margin:18px 0 0;
                                color:#ffffff;
                                font-size:14px;
                                line-height:1.5;
                            ">
                                ${escape(
                                    invitation
                                        ? "Team invitation"
                                        : "Business reporting"
                                )}
                            </p>

                        </td>

                    </tr>

                    <!-- EMAIL CONTENT -->

                    <tr>

                        <td style="
                            padding:24px 24px 8px;
                        ">

                            <p style="
                                margin:0 0 8px;
                                font-size:13px;
                                font-weight:bold;
                                color:#476b60;
                            ">
                                ${escape(business)}
                            </p>

                            <h1 style="
                                margin:0 0 24px;
                                font-size:27px;
                                line-height:1.3;
                                color:#163b35;
                            ">
                                ${escape(title)}
                            </h1>

                            <table
                                role="presentation"
                                width="100%"
                                cellspacing="0"
                                cellpadding="0"
                                border="0"
                            >

                                ${content}

                            </table>

                        </td>

                    </tr>

                    <!-- EMAIL FOOTER -->

                    <tr>

                        <td
                            bgcolor="#f4f8f6"
                            style="
                                padding:18px 24px;
                                border-top:1px solid #dce7e4;
                                color:#496a60;
                                font-size:12px;
                                line-height:1.6;
                            "
                        >

                            Powered by
                            <strong>Dosely</strong>
                            &middot;
                            ${escape(business)}

                            <br>

                            This is an automated notification.

                        </td>

                    </tr>

                </table>

            </td>

        </tr>

    </table>

</body>

</html>

    `;

    return {

        from: sender + " <" + cfg.from + ">",

        to: [email],

        subject: subjectLine,

        text,

        html

    };
}

async function send(
    p,
    id,
    cfg = config(),
    fetcher = globalThis.fetch
) {

    if (!cfg.ready) {
        throw new MailError(
            "Provider not configured",
            true
        );
    }

    let r;

    try {

        r = await fetcher(
            "https://api.resend.com/emails",

            {
                method: "POST",

                headers: {
                    Authorization:
                        "Bearer " + cfg.key,

                    "Content-Type":
                        "application/json",

                    "Idempotency-Key":
                        "dosely-" + id
                },

                body: JSON.stringify(p),

                signal: AbortSignal.timeout(12000)
            }
        );

    } catch {

        throw new MailError(
            "Network or provider timeout",
            true
        );

    }

    if (!r.ok) {

        throw new MailError(

            "Email provider HTTP " + r.status,

            r.status === 408 ||
            r.status === 409 ||
            r.status === 429 ||
            r.status >= 500
        );

    }

    let data;

    try {

        data = await r.json();

    } catch {

        throw new MailError(
            "Unconfirmed provider response",
            true
        );

    }

    if (
        typeof data?.id !== "string" ||
        !data.id
    ) {

        throw new MailError(
            "Unconfirmed provider response",
            true
        );

    }

    return data.id;
}

const hash = s =>
    createHash("sha256")
        .update(s)
        .digest("hex");

module.exports = {
    config,
    payload,
    send,
    hash,
    validEmail,
    MailError
};