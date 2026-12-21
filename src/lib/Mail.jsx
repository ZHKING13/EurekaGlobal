// L'e-mail part du serveur (server.mjs) : la clé Resend n'est plus dans le navigateur.
export const SendMail =async (values) => {
   const interest = values?.interest.map((interest) => {
    return interest.id;
  }).join(',')
  console.log("interestDATA",interest)
  try {
    const response = await fetch("/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "devis", ...values, interest }),
  });
  if (!response.ok) {
      throw new Error(`Envoi de l'e-mail impossible (${response.status})`);
    }
  } catch (error) {
    console.error("Erreur lors de l'envoi de l'e-mail :", error);
  }
}
