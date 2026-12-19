



Option Explicit

Dim shell, fso, scriptDir, rootDir, dataDir, logFile, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
dataDir = rootDir & "\data"

If Not fso.FolderExists(dataDir) Then
  fso.CreateFolder(dataDir)
End If

shell.CurrentDirectory = rootDir
logFile = dataDir & "\startup.log"
cmd = "cmd.exe /d /c ""node server.mjs >> """ & logFile & """ 2>&1"""
shell.Run cmd, 0, False
