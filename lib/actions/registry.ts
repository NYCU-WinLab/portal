import {
  createDrivePassword,
  listDrivePasswords,
  revokeDrivePassword,
} from "@/lib/actions/files-drive"
import {
  grantAdmin,
  listAdmins,
  listMembers,
  revokeAdmin,
} from "@/lib/actions/admins"
import { search } from "@/lib/actions/search"
import {
  getWikiPage,
  searchWikiPages,
  importWikiPage,
  listWikiPages,
  listWikiRevisions,
  saveWikiPage,
  uploadWikiFile,
} from "@/lib/actions/wiki"
import {
  addWikiCategory,
  listWikiCategories,
  removeWikiCategory,
  updateWikiCategory,
} from "@/lib/actions/wiki-categories"
import { listWikiTimeline, setMyWikiMention } from "@/lib/actions/wiki-links"
import {
  addBentoOrderItem,
  closeBentoOrder,
  copyBentoOrder,
  createBentoOrder,
  deleteBentoOrder,
  getBentoOrder,
  getBentoStats,
  listBentoOrders,
  rateBentoDish,
  removeBentoOrderItem,
  reopenBentoOrder,
  updateBentoOrder,
} from "@/lib/actions/bento"
import { getBentoRecap, markBentoRecapSeen } from "@/lib/actions/bento-recap"
import {
  createBentoRestaurant,
  deleteBentoRestaurant,
  getBentoMenuImage,
  getBentoRestaurant,
  listBentoRestaurants,
  setBentoMenu,
  setBentoMenuImage,
  setBentoOptionGroups,
  updateBentoRestaurant,
} from "@/lib/actions/bento-restaurants"
import {
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncement,
  listAnnouncements,
  markAnnouncementRead,
  updateAnnouncement,
} from "@/lib/actions/bulletin"
import {
  createApproveDocument,
  deleteApproveDocument,
  getApproveDocument,
  getApproveFile,
  listApproveDocuments,
  renameApproveDocument,
  setApproveFields,
  signApproveDocument,
  submitApproveDocument,
} from "@/lib/actions/approve"
import {
  addSshKey,
  createSshService,
  deleteSshKey,
  deleteSshService,
  grantSshService,
  importSshKeys,
  listMemberSshKeys,
  listMySshKeys,
  listSshKeyMembers,
  listSshKeyChanges,
  listSshServices,
  previewSshKeys,
  revokeSshServiceGrant,
  rotateSshServiceKey,
  setSshServiceKey,
  updateSshKey,
} from "@/lib/actions/keys"
import {
  confirmSshCa,
  deleteSshCa,
  listMySshCas,
  registerSshCa,
} from "@/lib/actions/ssh-cas"
import type { Action } from "@/lib/actions/define"
import type { ApiApp } from "@/lib/api-apps"
import { listHomePins, setHomePin } from "@/lib/actions/home"
import {
  acceptLabApplication,
  confirmLabApplication,
  createLabApplicationInvite,
  getApplicationSettings,
  getLabApplicationForConfirm,
  getLabApplicationForEdit,
  getLabApplicationInvite,
  getLabApplicationStatus,
  listApplicationSettings,
  listLabApplicationInvites,
  listLabApplications,
  rejectLabApplication,
  requestLabApplicationChanges,
  resubmitLabApplication,
  retryLabApplicationProvisioning,
  revokeLabApplicationInvite,
  sendLabApplicationLink,
  setApplicationMailGroup,
  setApplicationNotifiee,
  setApplySiteUrl,
  submitLabApplication,
  updateLabApplication,
  withdrawLabApplication,
} from "@/lib/actions/applications"
import { sendInvitation } from "@/lib/actions/invitations"
import { getDoorStatus, listDoorEvents, openDoor } from "@/lib/actions/door"
import { listMyDoorCards, listMyDoorEvents } from "@/lib/actions/door-mine"
import {
  addDoorCard,
  compareDoorCards,
  deleteDoorCard,
  importDoorCards,
  listDoorCardChanges,
  listDoorCards,
  updateDoorCard,
} from "@/lib/actions/door-cards"
import {
  getMyDoorGreeting,
  setDoorSpeakName,
  setDoorSuffix,
} from "@/lib/actions/door-greetings"
import {
  createDoorPhrase,
  deleteDoorPhrase,
  listDoorPhrases,
  updateDoorPhrase,
} from "@/lib/actions/door-phrases"
import {
  deleteDoorVoiceClip,
  getDoorVoiceClip,
  listDoorVoiceClips,
  listDoorVoices,
} from "@/lib/actions/door-voice"
import { createApiKey, listApiKeys, revokeApiKey } from "@/lib/actions/api-keys"
import { startStannySession } from "@/lib/actions/stanny"
import {
  addStannyEpisode,
  forgetStannyMemory,
  getStannyBudget,
  getStannyMemory,
  recordStannyUsage,
  rememberStannyFact,
  saveStannyProfile,
} from "@/lib/actions/stanny-memory"
import { listStannyDm, postStannyReply } from "@/lib/actions/stanny-chat"
import {
  getStannyQuestion,
  postStannyAnswer,
} from "@/lib/actions/stanny-channel"
import { getCard } from "@/lib/actions/chat-card-read"
import {
  createServiceKey,
  listServiceKeys,
  revokeServiceKey,
} from "@/lib/actions/service-keys"
import {
  deleteDoorSound,
  getDoorSound,
  listDoorSounds,
  renameDoorSound,
  replaceDoorSound,
  setDoorPlaylist,
  setDoorSoundDefault,
  uploadDoorSound,
} from "@/lib/actions/door-sounds"
import {
  createDoorSoundRule,
  deleteDoorSoundRule,
  listDoorSoundRules,
  updateDoorSoundRule,
} from "@/lib/actions/door-sound-rules"
import {
  addMailGroupMembers,
  getMailGroup,
  listCohorts,
  listMailGroupChanges,
  listMailGroupManagers,
  listMailGroups,
  listMyMailGroups,
  removeMailGroupMember,
  setMailGroupManager,
} from "@/lib/actions/groups"
import { listGameLeaderboard, recordGameScore } from "@/lib/actions/games"
import { deleteIpUser, listIpUsers, saveIpUser } from "@/lib/actions/ip-users"
import { listMailOutbox } from "@/lib/actions/mail-outbox"
import {
  authorizeDeveloperApp,
  deleteDeveloperApp,
  getDeveloperApp,
  getDeveloperIntegration,
  listDeveloperApps,
  listDeveloperScopeRequests,
  listMyAuthorizations,
  moveDeveloperAppToKeycloak,
  recoverDeveloperAppToken,
  registerDeveloperApp,
  requestDeveloperScopes,
  reviewDeveloperScopes,
  revokeMyAuthorization,
  rotateDeveloperSecret,
  setDeveloperAppEnabled,
  setDeveloperAppRecordings,
  updateDeveloperApp,
} from "@/lib/actions/developers"
import {
  getCloudFile,
  linkCloud,
  listCloudFiles,
  openCloudFile,
  unlinkCloud,
} from "@/lib/actions/cloud"
import {
  cancelFileUpload,
  getFileUpload,
  createFolder,
  deleteFile,
  getFile,
  getFileDownload,
  getFileInfo,
  listFiles,
  findFiles,
  listSharedFiles,
  getMyCloudUsage,
  listTrash,
  moveFile,
  purgeFile,
  renameFile,
  renewFileUpload,
  restoreFile,
  startFileUpload,
  uploadFile,
} from "@/lib/actions/files"
import { shareRecordingToChat } from "@/lib/actions/files-chat"
import { listFileEvents } from "@/lib/actions/files-events"
import { exportMyFiles } from "@/lib/actions/files-export"
import {
  archiveProject,
  listProjects,
  unarchiveProject,
  updateProject,
} from "@/lib/actions/files-projects"
import { getCloudUsage } from "@/lib/actions/files-space"
import {
  createFileLink,
  listFileShares,
  removeFileLink,
  shareFile,
  unshareFile,
} from "@/lib/actions/files-share"
import { createLeave, deleteLeave, listLeaves } from "@/lib/actions/leave"
import {
  getNextLabMeeting,
  listLabMeetings,
  updateMyLabMeeting,
} from "@/lib/actions/meetings"
import {
  addLabMeeting,
  deleteLabMeeting,
  fillPresenters,
  generateSemester,
  listMeetingChanges,
  setQuestioners,
  swapLabMeetings,
  updateLabMeeting,
} from "@/lib/actions/meetings-admin"
import {
  addPaper,
  addPaperTag,
  deletePaper,
  deletePaperTag,
  listPapers,
  listPaperTags,
  renamePaperTag,
  setShowPresentedPapers,
  updatePaper,
} from "@/lib/actions/papers"
import {
  addPresenter,
  listPresenters,
  movePresenter,
  removePresenter,
} from "@/lib/actions/presenters"
import { getProfile } from "@/lib/actions/profile"
import {
  addExpense,
  createClaim,
  deleteExpense,
  deleteReceipt,
  getReceiptFile,
  listClaims,
  listExpenses,
  listReceipts,
  remindUploader,
  updateClaim,
  updateExpense,
  updateReceipt,
  uploadReceipt,
} from "@/lib/actions/receipts"
import {
  getMemberAvatar,
  loadGravatars,
  loadMyGravatar,
  removeMemberAvatar,
  removeMyAvatar,
  setMyAvatar,
} from "@/lib/actions/avatars"
import {
  getMySignature,
  getMySignatureImage,
  setMySignature,
  setSignatureSettings,
} from "@/lib/actions/signature"
import {
  createTrip,
  deleteTrip,
  deleteTripFile,
  remindTripMember,
  exportTripFiles,
  getTrip,
  getTripFile,
  getTripStats,
  listTrips,
  updateTrip,
  updateTripFile,
  uploadTripFile,
} from "@/lib/actions/trip"
import {
  addReimburseEgress,
  addReimburseIngress,
  deleteReimburseEgress,
  deleteReimburseIngress,
  getReimburseBalance,
  getReimburseStats,
  listReimburseEntries,
  updateReimburseEgress,
  updateReimburseIngress,
} from "@/lib/actions/reimburse"
import {
  bookMeeting,
  cancelMeeting,
  getBookingAgenda,
  listInvitedBookings,
  getEpicDeliverables,
  listGroupEpics,
  listRoomAvailability,
  getMeeting,
  listMeetings,
  listProjectGroups,
  moveMeeting,
} from "@/lib/actions/rooms"
import {
  deleteStandingMeeting,
  listStandingMeetings,
  updateMeeting,
  setStandingMeetingActive,
} from "@/lib/actions/rooms-series"
import {
  addPlaylist,
  addSong,
  clearQueue,
  getLyrics,
  likeSong,
  listActivity,
  listLikedSongs,
  listPlayed,
  listQueue,
  nowPlaying,
  playNext,
  previousSong,
  removeSong,
  searchMusic,
  setAutoplay,
  setPaused,
  setVolume,
  skipSong,
  unlikeSong,
} from "@/lib/actions/music"
import { receiveMusicUpload, uploadMusicClip } from "@/lib/actions/music-clips"
import { musicHome } from "@/lib/actions/music-home"
import {
  getMusicSettings,
  setMusicSettings,
} from "@/lib/actions/music-settings"
import {
  addToPlaylist,
  createPlaylist,
  deletePlaylist,
  getPlaylistSongs,
  listPlaylists,
  movePlaylistSong,
  queuePlaylist,
  removeFromPlaylist,
  renamePlaylist,
  setPlaylistVisibility,
} from "@/lib/actions/music-playlists"
import { listAssets } from "@/lib/actions/assets"
import {
  getMemberCalendar,
  getMyCalendar,
  linkGoogleCalendar,
  listCalendars,
  rotateCalendarFeeds,
  setCalendarSource,
  addCalendarSource,
  removeCalendarSource,
  unlinkGoogleCalendar,
} from "@/lib/actions/calendar"
import {
  bookAppointment,
  getMyAppointmentSchedule,
  listAppointmentSlots,
  listMyAppointments,
  setAppointmentSchedule,
} from "@/lib/actions/appointments"
import {
  deletePhoto,
  getPhoto,
  getPhotoFile,
  listPhotos,
  listPhotoUploaders,
  setPhotoReaction,
  updatePhoto,
  uploadPhoto,
} from "@/lib/actions/gallery"
import {
  getFace,
  labelFaces,
  listFaceGroups,
  listPhotoPeople,
} from "@/lib/actions/gallery-faces"
import {
  listPhotoLabelRevisions,
  restorePhotoLabels,
  updatePhotoLabels,
} from "@/lib/actions/gallery-labels"
import {
  archiveInboxItem,
  createTask,
  getInboxThread,
  listMyInbox,
  markInboxRead,
  replyInbox,
  sendMessage,
  updateTask,
} from "@/lib/actions/inbox"
import {
  pingAgentWebhook,
  removeAgentWebhook,
  setAgentWebhook,
} from "@/lib/actions/agent-webhooks"
import {
  getInboxWebhook,
  pingInboxEvents,
  removeInboxWebhook,
  setInboxWebhook,
} from "@/lib/actions/inbox-events"
import {
  blockInboxSender,
  getInboxSettings,
  setInboxSettings,
  unblockInboxSender,
} from "@/lib/actions/inbox-safety"
import {
  addAppDevice,
  addPushDevice,
  listPushDevices,
  removePushDevice,
} from "@/lib/actions/push"
import { setWidgetToken } from "@/lib/actions/widget-push"
import {
  addMemberAlias,
  listMemberAliases,
  removeMemberAlias,
  resolveMember,
} from "@/lib/actions/member-aliases"
import { listLabMembers } from "@/lib/actions/members"
import { listLabMeetingStats } from "@/lib/actions/stats"
import { whoami } from "@/lib/actions/users"
import {
  addChannelMembers,
  createChannel,
  deleteChatMessage,
  editChatMessage,
  getChannel,
  getUnread,
  joinChannel,
  leaveChannel,
  listChannels,
  listMessages,
  markChannelRead,
  openDm,
  removeChannelMember,
  sendChatMessage,
  setChannelNotify,
  updateChannel,
} from "@/lib/actions/chat"
import { setChannelNickname } from "@/lib/actions/chat-nicknames"
import {
  addMessageReaction,
  listMessageReactions,
  removeMessageReaction,
} from "@/lib/actions/chat-reactions"
import { getMapPlace } from "@/lib/actions/chat-maps"
import { closePoll, createPoll, votePoll } from "@/lib/actions/chat-polls"
import { searchMessages } from "@/lib/actions/chat-search"
import {
  endCall,
  getCallToken,
  listCalls,
  startCall,
} from "@/lib/actions/calls"
import {
  callRecordingFile,
  dismissStannyFromCall,
  getCallRecordings,
  inviteStannyToCall,
  startCallRecording,
  stopCallRecording,
} from "@/lib/actions/call-extras"
import {
  attachFileToChat,
  getChatAttachment,
  openChatAttachment,
  receiveChatUpload,
  removeChatAttachment,
  uploadChatAttachment,
} from "@/lib/actions/chat-attachments"
import {
  createAgent,
  createAgentKey,
  disableAgent,
  listAgents,
  listMyAgents,
  registerAgent,
  revokeAgentKey,
  setPrimaryAgent,
  updateAgent,
} from "@/lib/actions/agents"
import {
  getAgentSsh,
  issueSshCertificate,
  setAgentSsh,
} from "@/lib/actions/agent-ssh"
import {
  getAgentAvatar,
  removeAgentAvatar,
  setAgentAvatar,
} from "@/lib/actions/agent-avatars"
import {
  getAgentNoticeSettings,
  listAgentNotices,
  setAgentNoticeSettings,
} from "@/lib/actions/agent-notices"

/** Every action, grouped by the app an API key must name to run it
 * (lib/api-apps.ts). app null: never through an API key, for actions
 * that manage access. MCP lists them in this order. */
export const actionGroups: { app: ApiApp | null; actions: Action[] }[] = [
  {
    app: "wiki",
    actions: [
      search,
      searchWikiPages,
      listWikiPages,
      getWikiPage,
      listWikiRevisions,
      saveWikiPage,
      importWikiPage,
      uploadWikiFile,
      listWikiTimeline,
      setMyWikiMention,
      listWikiCategories,
      addWikiCategory,
      updateWikiCategory,
      removeWikiCategory,
    ],
  },
  {
    app: "profile",
    actions: [
      whoami,
      getProfile,
      getMySignature,
      getMySignatureImage,
      setMySignature,
      setSignatureSettings,
      setMyAvatar,
      loadMyGravatar,
      loadGravatars,
      removeMyAvatar,
      removeMemberAvatar,
      listHomePins,
      setHomePin,
    ],
  },
  {
    app: "members",
    actions: [
      listLabMembers,
      resolveMember,
      listMemberAliases,
      addMemberAlias,
      removeMemberAlias,
    ],
  },
  {
    app: "inbox",
    actions: [
      listMyInbox,
      getInboxThread,
      sendMessage,
      replyInbox,
      markInboxRead,
      archiveInboxItem,
      createTask,
      updateTask,
      getInboxWebhook,
      setInboxWebhook,
      removeInboxWebhook,
      pingInboxEvents,
      getInboxSettings,
      setInboxSettings,
      blockInboxSender,
      unblockInboxSender,
      listPushDevices,
      addPushDevice,
      addAppDevice,
      removePushDevice,
      setWidgetToken,
    ],
  },
  {
    app: "chat",
    actions: [
      listChannels,
      getUnread,
      getChannel,
      listMessages,
      searchMessages,
      sendChatMessage,
      editChatMessage,
      deleteChatMessage,
      listMessageReactions,
      getCard,
      addMessageReaction,
      removeMessageReaction,
      createPoll,
      votePoll,
      closePoll,
      uploadChatAttachment,
      attachFileToChat,
      receiveChatUpload,
      getChatAttachment,
      openChatAttachment,
      removeChatAttachment,
      getMapPlace,
      listCalls,
      startCall,
      getCallToken,
      endCall,
      startCallRecording,
      stopCallRecording,
      getCallRecordings,
      callRecordingFile,
      inviteStannyToCall,
      dismissStannyFromCall,
      markChannelRead,
      setChannelNotify,
      setChannelNickname,
      openDm,
      createChannel,
      updateChannel,
      joinChannel,
      leaveChannel,
      addChannelMembers,
      removeChannelMember,
      listAgents,
      listMyAgents,
      listAgentNotices,
      getAgentNoticeSettings,
      setAgentNoticeSettings,
      setAgentWebhook,
      removeAgentWebhook,
      pingAgentWebhook,
      createAgent,
      setPrimaryAgent,
      updateAgent,
      setAgentAvatar,
      removeAgentAvatar,
      getAgentAvatar,
      disableAgent,
    ],
  },
  {
    app: "leave",
    actions: [listLeaves, createLeave, deleteLeave],
  },
  {
    app: "calendar",
    actions: [
      listCalendars,
      getMemberCalendar,
      getMyCalendar,
      setCalendarSource,
      addCalendarSource,
      removeCalendarSource,
      rotateCalendarFeeds,
      linkGoogleCalendar,
      unlinkGoogleCalendar,
      getMyAppointmentSchedule,
      listMyAppointments,
      setAppointmentSchedule,
      listAppointmentSlots,
      bookAppointment,
    ],
  },
  {
    app: "bulletin",
    actions: [
      listAnnouncements,
      getAnnouncement,
      markAnnouncementRead,
      createAnnouncement,
      updateAnnouncement,
      deleteAnnouncement,
    ],
  },
  {
    app: "assets",
    actions: [listAssets],
  },
  {
    app: "receipts",
    actions: [
      listExpenses,
      listClaims,
      listReceipts,
      getReceiptFile,
      uploadReceipt,
      addExpense,
      updateExpense,
      deleteExpense,
      remindUploader,
      createClaim,
      updateClaim,
      updateReceipt,
      deleteReceipt,
    ],
  },
  {
    app: "door",
    actions: [
      getDoorStatus,
      openDoor,
      listDoorEvents,
      listMyDoorCards,
      listMyDoorEvents,
    ],
  },
  {
    app: "greetings",
    actions: [
      getMyDoorGreeting,
      setDoorSuffix,
      setDoorSpeakName,
      listDoorVoices,
      listDoorSounds,
      getDoorSound,
      uploadDoorSound,
      renameDoorSound,
      replaceDoorSound,
      deleteDoorSound,
      setDoorPlaylist,
      setDoorSoundDefault,
      listDoorSoundRules,
      createDoorSoundRule,
      updateDoorSoundRule,
      deleteDoorSoundRule,
      listDoorPhrases,
      createDoorPhrase,
      updateDoorPhrase,
      deleteDoorPhrase,
      listDoorVoiceClips,
      getDoorVoiceClip,
      deleteDoorVoiceClip,
    ],
  },
  {
    app: "meetings",
    actions: [
      listLabMeetings,
      getNextLabMeeting,
      updateMyLabMeeting,
      listPapers,
      listPaperTags,
      setShowPresentedPapers,
      listPresenters,
      listLabMeetingStats,
      generateSemester,
      addLabMeeting,
      updateLabMeeting,
      deleteLabMeeting,
      swapLabMeetings,
      fillPresenters,
      setQuestioners,
      listMeetingChanges,
      addPaper,
      updatePaper,
      deletePaper,
      addPaperTag,
      renamePaperTag,
      deletePaperTag,
      addPresenter,
      removePresenter,
      movePresenter,
      listRoomAvailability,
      listMeetings,
      getMeeting,
      listProjectGroups,
      listGroupEpics,
      getEpicDeliverables,
      bookMeeting,
      cancelMeeting,
      moveMeeting,
      getBookingAgenda,
      listInvitedBookings,
      listStandingMeetings,
      setStandingMeetingActive,
      updateMeeting,
      deleteStandingMeeting,
    ],
  },
  {
    app: "bento",
    actions: [
      listBentoOrders,
      getBentoOrder,
      listBentoRestaurants,
      getBentoRestaurant,
      getBentoMenuImage,
      getBentoStats,
      getBentoRecap,
      markBentoRecapSeen,
      addBentoOrderItem,
      removeBentoOrderItem,
      rateBentoDish,
      copyBentoOrder,
      createBentoOrder,
      updateBentoOrder,
      closeBentoOrder,
      reopenBentoOrder,
      deleteBentoOrder,
      createBentoRestaurant,
      updateBentoRestaurant,
      deleteBentoRestaurant,
      setBentoMenu,
      setBentoOptionGroups,
      setBentoMenuImage,
    ],
  },
  {
    app: "reimburse",
    actions: [
      listReimburseEntries,
      getReimburseBalance,
      getReimburseStats,
      addReimburseEgress,
      updateReimburseEgress,
      deleteReimburseEgress,
      addReimburseIngress,
      updateReimburseIngress,
      deleteReimburseIngress,
    ],
  },
  {
    app: "trip",
    actions: [
      listTrips,
      getTrip,
      getTripFile,
      exportTripFiles,
      getTripStats,
      uploadTripFile,
      updateTripFile,
      deleteTripFile,
      remindTripMember,
      createTrip,
      updateTrip,
      deleteTrip,
    ],
  },
  {
    app: "approve",
    actions: [
      listApproveDocuments,
      getApproveDocument,
      getApproveFile,
      createApproveDocument,
      renameApproveDocument,
      setApproveFields,
      submitApproveDocument,
      signApproveDocument,
      deleteApproveDocument,
    ],
  },
  {
    app: "invitations",
    actions: [sendInvitation],
  },
  {
    // The first nine are for the apply site's service key only (they refuse
    // anyone else); the last two are for signed-in portal and accounts admins.
    app: "applications",
    actions: [
      submitLabApplication,
      getLabApplicationForConfirm,
      confirmLabApplication,
      getLabApplicationStatus,
      sendLabApplicationLink,
      withdrawLabApplication,
      getLabApplicationForEdit,
      resubmitLabApplication,
      getLabApplicationInvite,
      getApplicationSettings,
      setApplySiteUrl,
    ],
  },
  {
    // Its own app so a service key (viewer.winlab.tw's presence avatars)
    // can read pictures without the member's profile.
    app: "avatars",
    actions: [getMemberAvatar],
  },
  {
    app: "groups",
    actions: [
      listMailGroups,
      listMyMailGroups,
      getMailGroup,
      addMailGroupMembers,
      removeMailGroupMember,
      listMailGroupChanges,
      listMailGroupManagers,
      listCohorts,
    ],
  },
  {
    app: "games",
    actions: [listGameLeaderboard, recordGameScore],
  },
  {
    app: "stanny",
    actions: [
      getStannyMemory,
      rememberStannyFact,
      forgetStannyMemory,
      addStannyEpisode,
      saveStannyProfile,
      recordStannyUsage,
      getStannyBudget,
      listStannyDm,
      postStannyReply,
      getStannyQuestion,
      postStannyAnswer,
    ],
  },
  {
    // Portal admins review scope requests with a key too (issue 778); the
    // rest of /developers stays off API keys.
    app: "developers",
    actions: [listDeveloperScopeRequests, reviewDeveloperScopes],
  },
  {
    app: null,
    actions: [
      // Agent keys are issued on the web and through MCP only, never with
      // an API key, as for every other credential.
      createAgentKey,
      // Network drive passwords open the member's files: the same rule.
      listDrivePasswords,
      createDrivePassword,
      revokeDrivePassword,
      registerAgent,
      revokeAgentKey,
      // Letting an agent into machines is its owner's own sign-in; the
      // certificate itself takes the agent's key (/mcp, or
      // /api/agents/ssh-certificate).
      getAgentSsh,
      setAgentSsh,
      issueSshCertificate,
      listDoorCards,
      addDoorCard,
      updateDoorCard,
      deleteDoorCard,
      compareDoorCards,
      importDoorCards,
      listDoorCardChanges,
      setMailGroupManager,
      listIpUsers,
      listMailOutbox,
      saveIpUser,
      deleteIpUser,
      listDeveloperApps,
      getDeveloperApp,
      getDeveloperIntegration,
      registerDeveloperApp,
      updateDeveloperApp,
      rotateDeveloperSecret,
      setDeveloperAppEnabled,
      setDeveloperAppRecordings,
      deleteDeveloperApp,
      moveDeveloperAppToKeycloak,
      recoverDeveloperAppToken,
      requestDeveloperScopes,
      listMyAuthorizations,
      revokeMyAuthorization,
      authorizeDeveloperApp,
      listMembers,
      listAdmins,
      grantAdmin,
      revokeAdmin,
      listApiKeys,
      createApiKey,
      startStannySession,
      revokeApiKey,
      listServiceKeys,
      createServiceKey,
      revokeServiceKey,
      listSshServices,
      createSshService,
      rotateSshServiceKey,
      deleteSshService,
      grantSshService,
      revokeSshServiceGrant,
      listSshKeyChanges,
      // Adding a key and picking it for a service is how a member gets into
      // a machine, so a leaked API key must not be able to do it.
      addSshKey,
      previewSshKeys,
      updateSshKey,
      importSshKeys,
      deleteSshKey,
      setSshServiceKey,
      registerSshCa,
      confirmSshCa,
      deleteSshCa,
      // The account-application review, its invites and its settings: accounts admins
      // only, so no API key or service key may reach them.
      listLabApplications,
      updateLabApplication,
      requestLabApplicationChanges,
      acceptLabApplication,
      retryLabApplicationProvisioning,
      rejectLabApplication,
      listApplicationSettings,
      setApplicationNotifiee,
      setApplicationMailGroup,
      createLabApplicationInvite,
      listLabApplicationInvites,
      revokeLabApplicationInvite,
    ],
  },
  {
    app: "keys",
    actions: [
      listMySshKeys,
      listMemberSshKeys,
      listSshKeyMembers,
      listMySshCas,
    ],
  },
  {
    app: "music",
    actions: [
      nowPlaying,
      listQueue,
      listActivity,
      listPlayed,
      getLyrics,
      listLikedSongs,
      searchMusic,
      uploadMusicClip,
      receiveMusicUpload,
      addSong,
      addPlaylist,
      playNext,
      skipSong,
      previousSong,
      removeSong,
      clearQueue,
      setPaused,
      setVolume,
      setAutoplay,
      likeSong,
      unlikeSong,
      musicHome,
      listPlaylists,
      getPlaylistSongs,
      createPlaylist,
      renamePlaylist,
      setPlaylistVisibility,
      deletePlaylist,
      addToPlaylist,
      removeFromPlaylist,
      movePlaylistSong,
      queuePlaylist,
      getMusicSettings,
      setMusicSettings,
    ],
  },
  {
    app: "cloud",
    actions: [
      listCloudFiles,
      getCloudFile,
      openCloudFile,
      linkCloud,
      unlinkCloud,
      listFiles,
      listSharedFiles,
      findFiles,
      getFile,
      getFileInfo,
      getFileDownload,
      exportMyFiles,
      createFolder,
      uploadFile,
      startFileUpload,
      renewFileUpload,
      cancelFileUpload,
      getFileUpload,
      renameFile,
      moveFile,
      deleteFile,
      listTrash,
      restoreFile,
      purgeFile,
      listFileShares,
      shareFile,
      unshareFile,
      shareRecordingToChat,
      createFileLink,
      removeFileLink,
      getCloudUsage,
      getMyCloudUsage,
      listFileEvents,
      listProjects,
      archiveProject,
      unarchiveProject,
      updateProject,
    ],
  },
  {
    app: "gallery",
    actions: [
      listPhotos,
      getPhoto,
      getPhotoFile,
      listPhotoUploaders,
      uploadPhoto,
      updatePhoto,
      deletePhoto,
      setPhotoReaction,
      updatePhotoLabels,
      listPhotoLabelRevisions,
      restorePhotoLabels,
      listPhotoPeople,
      listFaceGroups,
      labelFaces,
      getFace,
    ],
  },
]

export const actions: Action[] = actionGroups.flatMap((g) => g.actions)

/** The app an action belongs to, by action name. */
export const appOfAction = new Map(
  actionGroups.flatMap((g) => g.actions.map((a) => [a.name, g.app] as const))
)

/** Changes announced outside an action, by the app whose data they touch;
 * null keeps them off API keys. `bun run api:check` fails when an
 * announceChange name is missing here. The music player's reports arrive
 * as player_<event>. */
export const backgroundChanges: Record<string, ApiApp | null> = {
  "player_*": "music",
  lab_application_provisioning: null,
  lab_application_retention: null,
  // The mail sender's own announcement (MAIL_CHANGE): /admins/mail only.
  mail_outbox: null,
  autoplay: "music",
  card_swipe: "door",
  compare_door_cards: null,
  room_daily_run: "meetings",
  room_meeting_callback: "meetings",
  meet_room: "meetings",
  store_door_voice_clip: "greetings",
  // Project channels following Keycloak groups (lib/actions/project-channels.ts).
  sync_project_channels: "chat",
  // A call card changed from LiveKit's webhook (lib/actions/call-cards.ts).
  "chat:call_card": "chat",
}

/** The app a change on /api/events belongs to, or null. */
export function appOfChange(name: string): ApiApp | null {
  if (name.startsWith("chat:")) return "chat"
  if (name.startsWith("player_")) return backgroundChanges["player_*"] ?? null
  if (Object.hasOwn(backgroundChanges, name))
    return backgroundChanges[name] ?? null
  return appOfAction.get(name) ?? null
}
