/** Every user-visible string the portal components show, by key. */
export const defaultLabels: Record<string, string> = {
  signOut: "Sign out",

  // Sign-in form: sign-in view
  signInTitle: "Sign in",
  email: "Email",
  password: "Password",
  signIn: "Sign in",
  forgotPassword: "Forgot password?",
  signedIn: "You are signed in.",
  forwardReturned:
    "You are signed in, but the page you asked for sent you back here. Your account may not have access to it.",

  // Sign-in form: forgot-password view
  forgotTitle: "Reset your password",
  forgotHint: "Enter your email and we will send you a temporary password.",
  sendReset: "Send temporary password",
  forgotSent:
    "If an account exists for that email, we have sent a temporary password to it.",
  backToSignIn: "Back to sign in",

  // Sign-in form: set-a-new-password view
  resetTitle: "Set a new password",
  resetHint:
    "You signed in with a temporary password. Choose a new password for your account.",
  newPassword: "New password",
  confirmPassword: "Confirm new password",
  savePassword: "Save password",
  skipReset: "Skip for now",
  passwordChanged: "Your password has been changed.",
  temporaryExpired:
    "Your temporary password has expired or was already used. Enter your email to get a new one.",
  resetRejected:
    "Your new password could not be saved. Sign in again with the temporary password from your email, then choose a new password.",

  // Sign-up form
  signUpTitle: "Create an account",
  signUp: "Create account",
  repeatPassword: "Confirm password",
  termsAccept: "I accept the terms of service.",
  termsLink: "Read the terms of service",
  termsRequired: "Accept the terms of service to continue.",
  accountCreated: "Your account has been created and you are signed in.",
  accountCreatedSignIn: "Your account was created. Sign in to continue.",
  emailInUse: "An account with this email address already exists.",
  captchaFailed:
    "We couldn't create your account. Check your email address, then try the security check again.",
  captchaLoadFailed:
    "The security check could not be loaded. Check your connection and try again.",
  signUpUnavailable: "Sign-up is not available right now.",

  // Profile
  profileTitle: "Your profile",
  firstName: "First name",
  lastName: "Last name",
  saveProfile: "Save changes",
  profileSaved: "Your changes have been saved.",
  profileNotSaved:
    "Your changes could not be saved. Check the fields and try again.",
  passwordNotChanged:
    "Your password could not be changed. Check the fields and try again.",
  nothingToSave: "There is nothing to change.",
  emailChangeHint: "To change your email, also enter your current password.",
  currentPassword: "Current password",
  changePasswordTitle: "Change password",
  changePassword: "Change password",

  // Order history
  ordersTitle: "Your orders",
  noOrders: "You have no orders yet.",
  loadMore: "Load more",
  ordersLoadFailed: "Your orders could not be loaded. Try again.",
  viewReceipt: "View receipt",

  // Subscriptions
  subscriptionsTitle: "Your subscriptions",
  noSubscriptions: "You have no subscriptions yet.",
  subscriptionsLoadFailed: "Your subscriptions could not be loaded. Try again.",
  subscriptionsTruncated: "Only the first {count} subscriptions are shown.",
  subscriptionActive: "Active",
  subscriptionInactive: "Inactive",
  subscriptionEnds: "Ends on {date}",
  subscriptionPaymentFailed: "Payment failed",
  subscriptionItem: "{quantity} × {name}",
  subscriptionTotal: "Total",
  frequency: "Frequency",
  nextPaymentDate: "Next payment date",
  updateBilling: "Update billing",
  cancelSubscription: "Cancel subscription",
  changeItems: "Change items",
  editSubscription: "Edit",
  closeEdit: "Close",
  saveSubscription: "Save changes",
  subscriptionSaved: "Your subscription has been updated.",
  subscriptionNotSaved:
    "Your subscription could not be updated. Check the values and try again.",
  subscriptionNotEditable: "This subscription cannot be changed online.",
  frequencyNotAllowed: "Choose one of the listed frequencies.",
  dateRequired: "Choose a date.",
  dateNotAllowed: "This date is not available. Choose another one.",
  frequencyDay: "Every day",
  frequencyDays: "Every {count} days",
  frequencyWeek: "Every week",
  frequencyWeeks: "Every {count} weeks",
  frequencyMonth: "Every month",
  frequencyMonths: "Every {count} months",
  frequencyYear: "Every year",
  frequencyYears: "Every {count} years",
  frequencyTwiceMonth: "Twice a month",

  // Payment method
  paymentMethodTitle: "Payment method",
  noCard: "You have no saved card.",
  cardSummary: "{type} ending {last4}, expires {expiry}",
  cardSummaryNoExpiry: "{type} ending {last4}",
  cardUnknownType: "Card",
  paymentLoadFailed: "Your payment method could not be loaded. Try again.",
  updateCard: "Update card",
  removeCard: "Remove card",
  saveCard: "Save card",
  cancelCard: "Cancel",
  cardFormTitle: "Card details",
  cardFormLoading: "Loading the card form…",
  cardFormLoadFailed:
    "The card form could not be loaded. Check your connection and try again.",
  cardNotAccepted:
    "Your card could not be verified. Check the details and try again.",
  cardSaved: "Your card has been saved.",
  cardRemoved: "Your card has been removed.",
  removeConfirm:
    "Remove your saved card? Subscriptions that use it will not be able to renew.",
  removeConfirmYes: "Yes, remove it",
  removeConfirmNo: "Cancel",
  cardNotSaved:
    "Your card could not be saved. Check the details and try again.",
  cardNotRemoved: "Your card could not be removed. Try again.",

  // Field rules
  nameTooLong: "Use at most 50 characters.",
  emailTooLong: "Use at most 100 characters.",
  currentPasswordRequired: "Enter your current password.",
  currentPasswordWrong: "The current password is incorrect.",
  emailNotAccepted:
    "This email address can't be used. It may be invalid or already in use.",
  emailRequired: "Enter your email address.",
  emailInvalid: "Enter a valid email address.",
  passwordRequired: "Enter a password.",
  passwordTooLong: "Use at most 50 characters.",
  passwordMismatch: "The passwords do not match.",

  // Errors
  signInFailed: "The email or password is incorrect.",
  tooManyAttempts: "Too many attempts. Try again later.",
  serverError:
    "Something went wrong. If you have tried several times, wait a while before trying again.",
  networkError:
    "Could not reach the store. Check your connection and try again.",
  cookiesBlocked:
    "Your browser did not keep the sign-in. Allow cookies for this site and try again.",
  sessionEnded: "Your session has ended. Sign in again.",
};

/** The default labels with `overrides` applied. Unknown keys are kept. */
export function mergeLabels(
  overrides?: Record<string, string>,
): Record<string, string> {
  const merged = { ...defaultLabels };
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (typeof value === "string") merged[key] = value;
    }
  }
  return merged;
}
