using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Runtime.CompilerServices;
using System.Windows.Input;
using ExclusiveMirror.Core.Models;
using ExclusiveMirror.ADB;

namespace ExclusiveMirror.Desktop
{
    public class MainViewModel : INotifyPropertyChanged
    {
        private NavSection _currentSection = NavSection.Dashboard;
        private DeviceInfo? _selectedDevice;
        private StreamMetrics _metrics = new StreamMetrics();

        public ObservableCollection<DeviceInfo> Devices { get; } = new ObservableCollection<DeviceInfo>();

        public NavSection CurrentSection
        {
            get => _currentSection;
            set { _currentSection = value; OnPropertyChanged(); }
        }

        public DeviceInfo? SelectedDevice
        {
            get => _selectedDevice;
            set { _selectedDevice = value; OnPropertyChanged(); }
        }

        public StreamMetrics Metrics
        {
            get => _metrics;
            set { _metrics = value; OnPropertyChanged(); }
        }

        public MainViewModel()
        {
            // Add default demo device
            var demoDev = new DeviceInfo
            {
                Serial = "EM-USB-DEVICE-01",
                Model = "Exclusive Mirror Virtual Device",
                AndroidVersion = "15.0",
                BatteryLevel = 94,
                ConnectionType = ConnectionMethod.Usb,
                IsAuthorized = true
            };
            Devices.Add(demoDev);
            SelectedDevice = demoDev;
            Metrics = new StreamMetrics
            {
                Active = true,
                Width = 1440,
                Height = 3120,
                CurrentFps = 120.0,
                AverageFps = 119.8,
                DroppedFrames = 0,
                EstimatedBitrateMbps = 24.5,
                CpuUsagePercent = 3.2,
                GpuUsagePercent = 6.4
            };
        }

        public event PropertyChangedEventHandler? PropertyChanged;
        protected void OnPropertyChanged([CallerMemberName] string? name = null) =>
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
    }
}
