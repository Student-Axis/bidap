# bidap

비밀 답

비답

## Version tracking

- Current app version starts at `v0.0.1`.
- Use `npm run deploy` for production deployment builds.
- Each successful deploy build automatically bumps the patch version:
  `0.0.1 -> 0.0.2 -> 0.0.3`.
- The deploy script updates `package.json`, `package-lock.json`, and
  `lib/version.ts`. If build verification fails, those files are restored.

async function recognizeFromFile(fileInput) {
  const file = fileInput.files[0];
  const base64 = await toBase64(file);

  const response = await fetch(
    "https://build.chipp.ai/api/v1/apps/7a9d95db-719a-41d1-b3d3-ba5920825ca1/chat",
    {
      method: "POST",
      headers: {
        "Authorization": "Bearer chipp_44622u2g5j4z6z3f2a3x0m33401g4g4y",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: "Extract all numbers from this image.",
        images: [{ data: base64.split(",")[1], mimeType: file.type }]
      }),
    }
  );

  const data = await response.json();
  console.log(data);
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
