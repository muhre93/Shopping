// Firebase-projektet "shopping-3da7c" (gratis Spark-plan). Web-config er ikke hemmelig – adgang styres af firestore.rules.
export const CONFIG = {
  firebase: {
    apiKey: 'AIzaSyAp4jhfwS8IGq3Y0CEEuY1UIMujD8uqJog',
    authDomain: 'shopping-3da7c.firebaseapp.com',
    projectId: 'shopping-3da7c',
    storageBucket: 'shopping-3da7c.firebasestorage.app',
    messagingSenderId: '234624662069',
    appId: '1:234624662069:web:1e17ef34ad888e73960f7c',
  },
  // Cloudflare Worker der kalder Gemini (AI-parser). Tom = kun den lokale danske parser.
  workerUrl: '',
};
